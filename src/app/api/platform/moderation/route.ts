import { NextResponse } from "next/server";
import { z } from "zod";
import { apiFailure, ApiError, audit, platformAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { decryptSecret } from "@/lib/security/crypto";
import { rasterImageType } from "@/lib/raster-image";
import { readObject } from "@/lib/storage";

const statuses = z.enum(["PENDING", "APPROVED", "REJECTED"]);
const number = z.string().trim().toUpperCase().regex(/^CP-[0-9A-F]{18}$/);
const metadata = { id: true, stage: true, source: true, status: true, spaceId: true, userId: true, createdAt: true, reviewerId: true, reviewedAt: true } as const;
const options = { headers: { "Cache-Control": "private, no-store" } };
type Image = { type: "image"; name?: string; mimeType: string; imageBase64: string };
type DatasetFile = { type: "dataset"; name: string; datasetId: string };
type Material = Image | { type: "text"; text: string; attachment?: Image | DatasetFile };

function fileResponse(bytes: BodyInit, type: string, name: string, inline = false) {
  const encodedName = encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (char) => "%" + char.charCodeAt(0).toString(16));
  return new NextResponse(bytes, { headers: {
    ...options.headers, "Content-Type": type, "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodedName}`,
  } });
}

export async function GET(request: Request) {
  try {
    await platformAccess();
    const query = new URL(request.url).searchParams;
    const id = query.get("id");
    if (id) {
      const entry = await prisma.moderationCase.findUnique({ where: { id: number.parse(id) }, select: { ...metadata, decisionNote: true, content: true } });
      if (!entry) throw new ApiError(404, "Review case not found / 未找到该审核编号");
      const { content, ...details } = entry;
      const material = JSON.parse(decryptSecret(content)) as Material;
      const attachment = material.type === "image" ? material : material.attachment;
      const name = attachment?.name || (attachment?.type === "image" ? `${entry.id}.${attachment.mimeType === "image/jpeg" ? "jpg" : attachment.mimeType === "image/webp" ? "webp" : "png"}` : undefined);
      const file = query.get("file");
      if (file === "text" && material.type === "text") return fileResponse(material.text, "text/plain; charset=utf-8", `${entry.id}.txt`);
      const dataset = attachment?.type === "dataset" ? await prisma.dataset.findFirst({
        where: { id: attachment.datasetId, spaceId: entry.spaceId, sourceType: "IMAGE" }, select: { objectKey: true },
      }) : null;
      const objectKey = dataset?.objectKey;
      const available = attachment?.type === "image" || Boolean(objectKey);
      if (file) {
        if (!name || !available || (file !== "preview" && file !== "download")) throw new ApiError(404, "Review file unavailable / 审核文件不可用");
        const bytes = attachment?.type === "image" ? Buffer.from(attachment.imageBase64, "base64") : objectKey ? (await readObject(objectKey).catch((error: unknown) => {
          if (error instanceof Error && error.name === "NoSuchKey") return { bytes: undefined };
          throw error;
        })).bytes : undefined;
        const mimeType = bytes && rasterImageType(bytes);
        if (!bytes || !mimeType) throw new ApiError(404, "Review file unavailable / 审核文件不可用");
        return fileResponse(new Uint8Array(bytes), mimeType, name, file === "preview");
      }
      const [submitter, workspace, reviewer] = await Promise.all([
        prisma.user.findUnique({ where: { id: entry.userId }, select: { name: true } }),
        prisma.space.findUnique({ where: { id: entry.spaceId }, select: { name: true } }),
        entry.reviewerId ? prisma.user.findUnique({ where: { id: entry.reviewerId }, select: { name: true } }) : null,
      ]);
      return NextResponse.json({ entry: {
        ...details, submitterName: submitter?.name, workspaceName: workspace?.name, reviewerName: reviewer?.name,
        content: material.type === "text" ? { type: "text", text: material.text } : { type: "image" },
        attachment: name ? { name, available } : null,
      } }, options);
    }
    const status = statuses.parse(query.get("status") ?? "PENDING");
    const page = z.coerce.number().int().min(1).max(1000000).parse(query.get("page") ?? 1);
    const stage = z.string().regex(/^[a-z_]{1,64}$/).optional().parse(query.get("stage") || undefined);
    const source = z.enum(["ai", "gateway", "ai_unavailable", "gateway_unavailable"]).optional().parse(query.get("source") || undefined);
    const where = { status, stage, source };
    const pageSize = 20;
    const total = await prisma.moderationCase.count({ where });
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const current = Math.min(page, pages);
    const entries = await prisma.moderationCase.findMany({
      where, orderBy: [{ createdAt: status === "PENDING" ? "asc" : "desc" }, { id: "asc" }],
      skip: (current - 1) * pageSize, take: pageSize, select: metadata,
    });
    return NextResponse.json({ entries, total, page: current, pages }, options);
  } catch (error) { return apiFailure(error); }
}

export async function PATCH(request: Request) {
  try {
    const admin = await platformAccess();
    const { id, status, decisionNote } = z.object({ id: number, decisionNote: z.string().trim().max(400).optional(), status: z.enum(["APPROVED", "REJECTED"]) }).parse(await request.json());
    const entry = await prisma.moderationCase.findUnique({ where: { id }, select: { spaceId: true } });
    if (!entry) throw new ApiError(404, "Review case not found / 未找到该审核编号");
    const reviewedAt = new Date();
    const updated = await prisma.moderationCase.updateMany({
      where: { id, status: "PENDING" },
      data: { status, decisionNote: decisionNote || null, reviewerId: admin.id, reviewedAt, ...(status === "REJECTED" ? { resumeData: null } : {}) },
    });
    if (!updated.count) throw new ApiError(409, "This case has already been decided / 该编号已完成复核，请刷新");
    await audit(admin.id, entry.spaceId, "platform.moderation.decision", { id, status });
    return NextResponse.json({ ok: true, reviewedAt, reviewerName: admin.name }, options);
  } catch (error) { return apiFailure(error); }
}
