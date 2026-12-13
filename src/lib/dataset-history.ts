import { guardDatasetLimit } from "./dataset-limit";
import type { Prisma } from "@prisma/client";
import { ApiError, type workspaceAccess } from "./access";
import { editTable, requireTable, type TableChange } from "./dataset-edits";
import { prisma } from "./prisma";
import { reviewContent } from "./security/moderation";
import { uploadConfig } from "./system-config";

type Access = Awaited<ReturnType<typeof workspaceAccess>>;
type Tx = Prisma.TransactionClient;
const missing = () => new ApiError(404, "Dataset not found / 未找到数据集");
const conflict = () => new ApiError(409, "Dataset changed. Refresh first / 数据集已变更，请刷新后重试");
const options = { timeout: 30000 };

async function log(tx: Tx, { user, space }: Access, action: string, detail: Prisma.InputJsonValue) {
  if ((space.settings as { auditEnabled?: boolean } | null)?.auditEnabled !== false) {
    await tx.auditLog.create({ data: { userId: user.id, spaceId: space.id, action, detail } });
  }
}

async function lock(tx: Tx, spaceId: string, id: string) {
  const rows = await tx.$queryRaw`SELECT "id" FROM "Dataset" WHERE "id" = ${id} AND "spaceId" = ${spaceId} FOR UPDATE` as { id: string }[];
  if (!rows.length) throw missing();
}

export async function reviseDataset(access: Access, id: string, change: TableChange, signal: AbortSignal) {
  const { user, space } = access;
  const spaceId = space.id;
  const where = { id, spaceId, status: "READY" } as const;
  const dataset = await prisma.dataset.findFirst({
    where, include: { evidence: { where: { kind: { in: ["TABLE", "OCR"] } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 1 } },
  });
  if (!dataset) throw missing();
  const evidence = dataset.evidence[0];
  const current = requireTable(evidence?.content);
  if ((current.version ?? 1) !== change.version) throw conflict();
  const version = change.version + 1;
  let content, description;
  if (change.action === "edit") {
    const limits = await uploadConfig();
    content = editTable(current, change, limits.maxRows);
    description = content.summary;
    const copy = [...change.edits.map(e => e.value), ...change.added.flatMap(row => Object.values(row))].join("\n");
    if (copy.trim()) {
      const image = evidence.kind === "OCR";
      await reviewContent({ userId: user.id, spaceId }, image ? "imageText" : "savedText", "dataset_edit", copy,
        signal, { key: JSON.stringify([id, change.version]), data: null }, image ? { datasetId: id, name: dataset.name } : undefined);
    }
  } else {
    if (change.target >= change.version) throw new ApiError(400, "Choose an older revision / 请选择旧版本");
    const [past] = await prisma.$queryRaw<{ content: Prisma.JsonValue; description: string | null }[]>`
      SELECT "content", "description" FROM "DatasetRevision"
      WHERE "spaceId" = ${spaceId} AND "datasetId" = ${id} AND "version" = ${change.target}`;
    if (!past) throw new ApiError(404, "Version not found / 未找到版本");
    content = requireTable(past.content);
    description = past.description;
  }
  const rowCount = content.rows.length;
  signal.throwIfAborted();
  return prisma.$transaction(async tx => {
    await lock(tx, spaceId, id);
    // Compare the live version under the lock after moderation, before taking a snapshot.
    const saved = await tx.$executeRaw`
      INSERT INTO "DatasetRevision" ("spaceId","datasetId","version","content","description","rowCount","healthScore","updatedAt")
      SELECT d."spaceId", d.id, ${change.version}::int, e.content, d.description, d."rowCount", d."healthScore", d."updatedAt"
      FROM "Dataset" d JOIN "Evidence" e ON e."datasetId" = d.id
      WHERE d.id = ${id} AND d."spaceId" = ${spaceId} AND d.status = 'READY' AND e.id = ${evidence.id}
      AND COALESCE((e.content->>'version')::int, 1) = ${change.version}
      ON CONFLICT DO NOTHING`;
    if (!saved) throw conflict();
    await tx.evidence.update({ where: { id: evidence.id }, data: { content: { ...content, version } as Prisma.InputJsonValue } });
    const healthScore = (content as { profile?: { qualityScore?: number } }).profile?.qualityScore ?? null;
    await tx.dataset.update({ where: { id }, data: { description, rowCount, healthScore, columnCount: content.columns.length } });
    await log(tx, access, "dataset." + change.action, { datasetId: id, version, rowCount,
      ...(change.action === "edit" ? { edits: change.edits.length, added: change.added.length, removed: change.removed.length } : { target: change.target }) });
    return { ok: true, version, rowCount };
  }, options);
}

export async function trashDataset(access: Access, id: string) {
  const spaceId = access.space.id;
  await prisma.$transaction(async tx => {
    await lock(tx, spaceId, id);
    // A data editor must not implicitly cancel an administrator's report schedule.
    const scheduled = await tx.$queryRaw`SELECT id FROM "ReportSchedule" WHERE "datasetId" = ${id} LIMIT 1`;
    if (Array.isArray(scheduled) && scheduled.length) throw new ApiError(409,
      "Ask a manager to cancel the report schedule first / 请先由管理员在报告中心取消此数据集的定时报表计划");
    // The existing foreign keys clear the two links and cascade evidence on delete.
    const archived = await tx.$executeRaw`
      INSERT INTO "DatasetTrash" ("spaceId","datasetId","deletedBy","dataset","evidence","analysisIds","reportIds")
      SELECT d."spaceId", d.id, ${access.user.id}, to_jsonb(d),
        COALESCE((SELECT jsonb_agg(e) FROM "Evidence" e WHERE e."datasetId" = d.id), '[]'::jsonb),
        ARRAY(SELECT id FROM "Analysis" WHERE "datasetId" = d.id),
        ARRAY(SELECT id FROM "Report" WHERE "datasetId" = d.id AND "spaceId" = d."spaceId")
      FROM "Dataset" d WHERE d.id = ${id} AND d."spaceId" = ${spaceId}`;
    if (!archived) throw missing();
    await tx.dataset.delete({ where: { id } });
    await log(tx, access, "dataset.delete", { datasetId: id, recoverable: true });
  }, options);
}

export async function restoreDataset(access: Access, id: string) {
  const spaceId = access.space.id;
  await prisma.$transaction(async tx => {
    const [row] = await tx.$queryRaw<{ ownerId: string; analysisIds: string[]; reportIds: string[] }[]>`
      SELECT "dataset"->>'ownerId' AS "ownerId", "analysisIds", "reportIds" FROM "DatasetTrash"
      WHERE "spaceId" = ${spaceId} AND "datasetId" = ${id} FOR UPDATE`;
    if (!row) throw missing();
    await guardDatasetLimit(tx, row.ownerId);
    await tx.$executeRaw`INSERT INTO "Dataset"
      SELECT (jsonb_populate_record(NULL::"Dataset", "dataset")).* FROM "DatasetTrash"
      WHERE "spaceId" = ${spaceId} AND "datasetId" = ${id}`;
    await tx.$executeRaw`INSERT INTO "Evidence"
      SELECT e.* FROM "DatasetTrash" t CROSS JOIN LATERAL jsonb_populate_recordset(NULL::"Evidence", t.evidence) e
      WHERE t."spaceId" = ${spaceId} AND t."datasetId" = ${id}`;
    if (row.analysisIds.length) await tx.analysis.updateMany({ where: { id: { in: row.analysisIds }, datasetId: null }, data: { datasetId: id } });
    if (row.reportIds.length) await tx.report.updateMany({ where: { id: { in: row.reportIds }, datasetId: null, spaceId }, data: { datasetId: id } });
    await tx.$executeRaw`DELETE FROM "DatasetTrash" WHERE "spaceId" = ${spaceId} AND "datasetId" = ${id}`;
    await log(tx, access, "dataset.restore", { datasetId: id });
  }, options);
}
