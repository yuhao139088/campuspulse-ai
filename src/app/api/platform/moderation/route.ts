import { NextResponse } from "next/server";
import { z } from "zod";
import { apiFailure, ApiError, audit, platformAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { decryptSecret } from "@/lib/security/crypto";

const statuses = z.enum(["PENDING", "APPROVED", "REJECTED"]);
const number = z.string().trim().toUpperCase().regex(/^CP-[0-9A-F]{18}$/);
const metadata = { id: true, stage: true, source: true, status: true, spaceId: true, userId: true, createdAt: true, reviewerId: true, reviewedAt: true } as const;
const options = { headers: { "Cache-Control": "private, no-store" } };

export async function GET(request: Request) {
  try {
    await platformAccess();
    const query = new URL(request.url).searchParams;
    const id = query.get("id");
    if (id) {
      const entry = await prisma.moderationCase.findUnique({ where: { id: number.parse(id) }, select: { ...metadata, content: true } });
      if (!entry) throw new ApiError(404, "Review case not found / 未找到该审核编号");
      const { content, ...details } = entry;
      return NextResponse.json({ entry: { ...details, content: JSON.parse(decryptSecret(content)) } }, options);
    }
    const status = statuses.parse(query.get("status") ?? "PENDING");
    const entries = await prisma.moderationCase.findMany({ where: { status }, orderBy: { createdAt: "desc" }, take: 50, select: metadata });
    return NextResponse.json({ entries }, options);
  } catch (error) { return apiFailure(error); }
}

export async function PATCH(request: Request) {
  try {
    const admin = await platformAccess();
    const { id, status } = z.object({ id: number, status: z.enum(["APPROVED", "REJECTED"]) }).parse(await request.json());
    const entry = await prisma.moderationCase.findUnique({ where: { id }, select: { spaceId: true } });
    if (!entry) throw new ApiError(404, "Review case not found / 未找到该审核编号");
    const updated = await prisma.moderationCase.updateMany({
      where: { id, status: "PENDING" },
      data: { status, reviewerId: admin.id, reviewedAt: new Date(), ...(status === "REJECTED" ? { resumeData: null } : {}) },
    });
    if (!updated.count) throw new ApiError(409, "This case has already been decided / 该编号已完成复核，请刷新");
    await audit(admin.id, entry.spaceId, "platform.moderation.decision", { id, status });
    return NextResponse.json({ ok: true }, options);
  } catch (error) { return apiFailure(error); }
}
