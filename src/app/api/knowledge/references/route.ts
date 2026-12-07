import { NextResponse } from "next/server";
import { z } from "zod";
import { apiFailure, ApiError, audit, workspaceAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { reviewContent } from "@/lib/security/moderation";

const fields = z.object({ title: z.string().trim().min(1).max(120), content: z.string().trim().min(1).max(4000) });

export async function GET() {
  try {
    const { space, user, role } = await workspaceAccess();
    const references = user.demo ? [] : await prisma.workspaceReference.findMany({ where: { spaceId: space.id }, orderBy: { updatedAt: "desc" }, take: 100 });
    return NextResponse.json({ references, canEdit: !user.demo && ["OWNER", "ADMIN", "EDITOR"].includes(role) });
  } catch (error) { return apiFailure(error); }
}

export async function POST(request: Request) {
  try {
    const { space, user } = await workspaceAccess(true);
    if (user.demo) throw new ApiError(403, "Demo workspace is read-only / 演示资料库仅供浏览");
    const data = fields.parse(await request.json());
    await reviewContent({ userId: user.id, spaceId: space.id }, "savedText", "reference_write", data.title + "\n" + data.content, request.signal);
    const reference = await prisma.workspaceReference.create({ data: { ...data, spaceId: space.id } });
    await audit(user.id, space.id, "knowledge.create", { referenceId: reference.id, version: 1 });
    return NextResponse.json({ reference }, { status: 201 });
  } catch (error) { return apiFailure(error); }
}

export async function PUT(request: Request) {
  try {
    const { space, user } = await workspaceAccess(true);
    if (user.demo) throw new ApiError(403, "Demo workspace is read-only / 演示资料库仅供浏览");
    const { id, version, ...data } = fields.extend({ id: z.string().min(1).max(100), version: z.number().int().positive() }).parse(await request.json());
    const existing = await prisma.workspaceReference.findFirst({ where: { id, spaceId: space.id, version }, select: { id: true } });
    if (!existing) throw new ApiError(409, "Reference changed or unavailable; reload it / 资料已更新或不可用，请刷新");
    await reviewContent({ userId: user.id, spaceId: space.id }, "savedText", "reference_write", data.title + "\n" + data.content, request.signal);
    const saved = await prisma.workspaceReference.updateMany({ where: { id, spaceId: space.id, version }, data: { ...data, version: { increment: 1 } } });
    if (!saved.count) throw new ApiError(409, "Reference changed or unavailable; reload it / 资料已更新或不可用，请刷新");
    await audit(user.id, space.id, "knowledge.update", { referenceId: id, version: version + 1 });
    return NextResponse.json({ ok: true });
  } catch (error) { return apiFailure(error); }
}

export async function DELETE(request: Request) {
  try {
    const { space, user } = await workspaceAccess(true);
    if (user.demo) throw new ApiError(403, "Demo workspace is read-only / 演示资料库仅供浏览");
    const { id, version } = z.object({ id: z.string().min(1).max(100), version: z.number().int().positive() }).parse(await request.json());
    const deleted = await prisma.workspaceReference.deleteMany({ where: { id, spaceId: space.id, version } });
    if (!deleted.count) throw new ApiError(409, "Reference changed or unavailable; reload it / 资料已更新或不可用，请刷新");
    await audit(user.id, space.id, "knowledge.delete", { referenceId: id, version });
    return NextResponse.json({ ok: true });
  } catch (error) { return apiFailure(error); }
}
