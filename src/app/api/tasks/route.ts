import { NextResponse } from "next/server";
import { z } from "zod";
import { workspaceAccess, apiFailure, ApiError, audit } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { workspaceAnalysis } from "@/lib/ai/saved-analysis";
import { reviewContent } from "@/lib/security/moderation";

export async function GET() { try { const { space } = await workspaceAccess(); return NextResponse.json({ tasks: await prisma.actionTask.findMany({ where: { spaceId: space.id }, orderBy: { createdAt: "desc" } }) }); } catch (error) { return apiFailure(error); } }
export async function POST(request: Request) {
  try {
    const { space, user } = await workspaceAccess(true);
    const { title, analysisId } = z.object({ title: z.string().trim().min(1).max(1000), analysisId: z.string().min(1).max(100).optional() }).parse(await request.json());
    if (analysisId) await workspaceAnalysis(space.id, analysisId);
    await reviewContent({ userId: user.id, spaceId: space.id }, "savedText", "task_create", title, request.signal);
    const task = await prisma.actionTask.create({ data: { title, analysisId, userId: user.id, spaceId: space.id } });
    await audit(user.id, space.id, "task.create", { title, ...(analysisId ? { analysisId } : {}) });
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) { return apiFailure(error); }
}
export async function PATCH(request: Request) {
  try {
    const { space, user } = await workspaceAccess(true);
    const { id, status } = z.object({ id: z.string().min(1).max(100), status: z.enum(["OPEN", "DONE"]) }).parse(await request.json());
    const updated = await prisma.actionTask.updateMany({ where: { id, spaceId: space.id }, data: { status } });
    if (!updated.count) throw new ApiError(404, "Task not found / 未找到任务");
    await audit(user.id, space.id, "task.update", { id, status });
    return NextResponse.json({ ok: true });
  } catch (error) { return apiFailure(error); }
}
