import { NextResponse } from "next/server";
import { workspaceAccess, apiFailure, ApiError, audit } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { revisionNumber, tableChange } from "@/lib/dataset-edits";
import { restoreDataset, reviseDataset, trashDataset } from "@/lib/dataset-history";
import { inspectDataset, type DataRow } from "@/lib/ai/tools";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { uploadConfig } from "@/lib/system-config";
import { reviewContent } from "@/lib/security/moderation";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { space, user, role } = await workspaceAccess();
    const { id } = await context.params;
    const query = new URL(request.url).searchParams;
    const rawPage = query.get("page");
    if (query.get("view") === "chart-fields") {
      const dataset = await prisma.dataset.findFirst({ where: { id, spaceId: space.id }, select: { id: true, status: true, rowCount: true } });
      if (!dataset) throw new ApiError(404, "Dataset not found / 未找到数据集");
      const [fields] = await prisma.$queryRaw<{ columns: string[] | null; numericColumns: string[] | null }[]>`
        SELECT "content"->'columns' AS "columns", "content"->'profile'->'numericColumns' AS "numericColumns"
        FROM "Evidence" WHERE "datasetId" = ${id} AND "kind" IN ('OCR', 'TABLE') ORDER BY "createdAt", "id" LIMIT 1`;
      if (!fields?.numericColumns && dataset.status === "READY") {
        const evidence = await prisma.evidence.findFirst({ where: { datasetId: id, kind: { in: ["OCR", "TABLE"] } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { content: true } });
        const data = evidence?.content as { rows?: DataRow[]; columns?: string[] } | undefined;
        return NextResponse.json({ dataset, columns: data?.columns ?? [], numericColumns: inspectDataset(data?.rows ?? []).numericColumns });
      }
      return NextResponse.json({ dataset, columns: fields?.columns ?? [], numericColumns: fields?.numericColumns ?? [] });
    }
    if (rawPage !== null) {
      const requested = z.coerce.number().int().min(1).max(20000).parse(rawPage);
      const selected = query.has("version") ? revisionNumber.parse(Number(query.get("version"))) : null;
      return await prisma.$transaction(async tx => {
        const dataset = await tx.dataset.findFirst({ where: { id, spaceId: space.id } });
        if (!dataset) throw new ApiError(404, "Dataset not found / 未找到数据集");
        const history = await tx.$queryRaw<{ version: number; updatedAt: Date; rowCount: number; healthScore: number | null; description: string | null }[]>`
          SELECT "version", "updatedAt", "rowCount", "healthScore", "description" FROM "DatasetRevision"
          WHERE "spaceId" = ${space.id} AND "datasetId" = ${id} ORDER BY "version" DESC`;
        const latest = (history[0]?.version ?? 0) + 1;
        const version = selected ?? latest;
        const past = history.find(entry => entry.version === version);
        if (version !== latest && !past) throw new ApiError(404, "Version not found / 未找到版本");
        const size = 50;
        const total = past?.rowCount ?? dataset.rowCount;
        const page = Math.min(requested, Math.max(1, Math.ceil(total / size)));
        const start = (page - 1) * size;
        const evidence = await tx.$queryRaw<{ kind: string; content: Prisma.JsonValue }[]>`
          WITH evidence AS (
            SELECT e.kind, COALESCE(v.content, e.content) AS content
            FROM "Evidence" e LEFT JOIN "DatasetRevision" v ON v."datasetId" = e."datasetId"
              AND v."spaceId" = ${space.id} AND v.version = ${version}
            WHERE e."datasetId" = ${id} AND e.kind IN ('OCR','TABLE')
            ORDER BY e."createdAt", e.id LIMIT 1
          )
          SELECT evidence."kind", jsonb_build_object(
            'columns', evidence."content"->'columns', 'dictionary', evidence."content"->'dictionary',
            'profile', evidence."content"->'profile', 'duplicates', evidence."content"->'duplicates',
            'sourceSheet', evidence."content"->'sourceSheet',
            'ocr', CASE WHEN evidence."content"->'ocr'->'text' IS NOT NULL
              THEN jsonb_build_object('text', evidence."content"->'ocr'->'text', 'model', evidence."content"->'ocr'->'model', 'method', evidence."content"->'ocr'->'method') END,
            'rows', COALESCE((
              SELECT jsonb_agg(evidence."content"->'rows'->position ORDER BY position)
              FROM generate_series(${start}::integer, ${Math.min(start + size, total) - 1}::integer) AS indexes(position)
              WHERE evidence."content"->'rows'->position IS NOT NULL
            ), '[]'::jsonb)
          ) AS "content" FROM evidence`;
        const versions = history.map(({ version, updatedAt, rowCount }) => ({ version, updatedAt, rowCount }));
        const canEdit = !user.demo && ["EDITOR", "ADMIN", "OWNER"].includes(role);
        return NextResponse.json({ dataset: { ...dataset, ...past, evidence }, versions, latest, version, canEdit,
          page: { number: page, size, total } }, { headers: { "Cache-Control": "private, no-store" } });
      }, { isolationLevel: "RepeatableRead" });
    }
    const dataset = await prisma.dataset.findFirst({ where: { id, spaceId: space.id }, include: { evidence: true } });
    if (!dataset) throw new ApiError(404, "Dataset not found");
    return NextResponse.json({ dataset });
  } catch (error) { return apiFailure(error); }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { space, user } = await workspaceAccess(true);
    const { id } = await context.params;
    const { edits, removed, added } = z.object({
      edits: z.array(z.object({ row: z.number().int().min(0), field: z.string().min(1), value: z.string().max(500) })).max(2000),
      removed: z.array(z.number().int().min(0)).max(1000).default([]),
      added: z.array(z.record(z.string().min(1), z.string().max(500))).max(200).default([]),
    }).parse(await request.json());
    const limits = added.length ? await uploadConfig() : null;
    const reviewCopy = [...edits.map((item) => item.value), ...added.flatMap((row) => Object.values(row))].join("\n");
    if (reviewCopy.trim()) {
      const pending = await prisma.dataset.findFirst({ where: { id, spaceId: space.id, sourceType: "IMAGE", status: "PROCESSING" }, select: { id: true, name: true } });
      if (!pending) throw new ApiError(404, "Pending image dataset not found / 未找到待校对图片");
      await reviewContent({ userId: user.id, spaceId: space.id }, "imageText", "image_correction", reviewCopy, request.signal, undefined, { datasetId: pending.id, name: pending.name });
    }
    const result = await prisma.$transaction(async (transaction) => {
      const dataset = await transaction.dataset.findFirst({ where: { id, spaceId: space.id, sourceType: "IMAGE" }, include: { evidence: { where: { kind: "OCR" } } } });
      if (!dataset) throw new ApiError(404, "Image dataset not found / 未找到图片数据集");
      const evidence = dataset.evidence[0];
      const document = evidence?.content as { rows?: DataRow[]; columns?: string[] } | undefined;
      if (dataset.status !== "PROCESSING") throw new ApiError(409, "Image review is no longer pending / 这份图片已完成校对");
      if (!document?.rows?.length || !document.columns?.length) throw new ApiError(422, "No structured records to confirm / 没有可确认的结构化记录");
      const original = document.rows;
      const editable = original.map((row) => ({ ...row }));
      const columns = new Set(document.columns);
      const removedRows = new Set(removed);
      if (removed.some((index) => !Object.hasOwn(original, index))) throw new ApiError(400, "Unknown row to remove / 删除行不存在");
      const acceptedEdits = [];
      for (const edit of edits) {
        if (!Object.hasOwn(editable, edit.row) || !columns.has(edit.field) || removedRows.has(edit.row)) throw new ApiError(400, "Unknown data row or column / 数据行或字段不匹配");
        const before = original[edit.row][edit.field] ?? null;
        Object.defineProperty(editable[edit.row], edit.field, { value: edit.value.trim() || null, enumerable: true, writable: true, configurable: true });
        acceptedEdits.push({ ...edit, before });
      }
      const appended = added.map((row) => {
        if (Object.keys(row).some((field) => !columns.has(field)) || !Object.values(row).some((value) => value.trim())) throw new ApiError(400, "Fill at least one known field in each new row / 新增行需填写至少一个有效字段");
        return Object.fromEntries(document.columns!.map((field) => [field, Object.hasOwn(row, field) ? row[field].trim() || null : null]));
      });
      const rows = [...editable.filter((_, index) => !removedRows.has(index)), ...appended];
      if (!rows.length || (limits && rows.length > limits.maxRows)) throw new ApiError(422, "Reviewed dataset must have a valid number of rows / 校对后的数据行数不符合限制");
      const profile = inspectDataset(rows);
      const dictionary = document.columns.map((field) => ({ field, meaning: field, type: profile.numericColumns.includes(field) ? "number" : "text" }));
      const updated = await transaction.dataset.updateMany({ where: { id, spaceId: space.id, status: "PROCESSING" }, data: { status: "READY", rowCount: rows.length, healthScore: profile.qualityScore } });
      if (!updated.count) throw new ApiError(409, "Image review is no longer pending / 这份图片已完成校对");
      await transaction.evidence.update({ where: { id: evidence.id }, data: { content: { ...document, rows, profile, dictionary, review: { reviewedAt: new Date().toISOString(), reviewedBy: user.id, edits: acceptedEdits, removed: [...removedRows].map((index) => ({ index, before: original[index] })), added: appended } } as Prisma.InputJsonValue } });
      return { rowCount: rows.length, edits: edits.length };
    });
    await audit(user.id, space.id, "dataset.review", { datasetId: id, ...result });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) { return apiFailure(error); }
}

type Context = { params: Promise<{ id: string }> };

async function writer() {
  const access = await workspaceAccess(true);
  if (access.user.demo) throw new ApiError(403, "Demo is read-only / 演示空间只读");
  return access;
}

export async function PUT(request: Request, context: Context) {
  try {
    const access = await writer();
    const { id } = await context.params;
    const change = tableChange.parse(await request.json().catch(() => null));
    return NextResponse.json(await reviseDataset(access, id, change, request.signal));
  } catch (error) { return apiFailure(error); }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    await trashDataset(await writer(), (await context.params).id);
    return NextResponse.json({ ok: true });
  } catch (error) { return apiFailure(error); }
}

export async function POST(request: Request, context: Context) {
  try {
    const access = await writer();
    z.strictObject({ action: z.literal("restore") }).parse(await request.json().catch(() => null));
    await restoreDataset(access, (await context.params).id);
    return NextResponse.json({ ok: true });
  } catch (error) { return apiFailure(error); }
}
