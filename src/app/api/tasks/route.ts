import { NextResponse } from "next/server";
import { z } from "zod";
import { workspaceAccess, apiFailure, ApiError, audit } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { workspaceAnalysis } from "@/lib/ai/saved-analysis";
import { reviewContent } from "@/lib/security/moderation";

const taskId = z.string().min(1).max(100);
const editableRoles = ["OWNER", "ADMIN", "EDITOR"];

export async function GET() {
  try {
    const { space, user, role } = await workspaceAccess();
    if (user.demo) return NextResponse.json({ tasks: [], members: [], canEdit: false });
    const [tasks, memberships] = await Promise.all([
      prisma.actionTask.findMany({ where: { spaceId: space.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
      prisma.membership.findMany({ where: { spaceId: space.id, role: { in: ["OWNER", "ADMIN", "EDITOR"] }, user: { disabled: false } }, select: { user: { select: { id: true, name: true } } } }),
    ]);
    return NextResponse.json({ tasks, members: memberships.map(({ user }) => user), canEdit: editableRoles.includes(role) });
  } catch (error) { return apiFailure(error); }
}
export async function POST(request: Request) {
  try {
    const { space, user } = await workspaceAccess(true);
    if (user.demo) throw new ApiError(403, "Demo tasks are read-only / 演示任务仅供浏览");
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
    if (user.demo) throw new ApiError(403, "Demo tasks are read-only / 演示任务仅供浏览");
    const { id, status, assigneeId, dueOn, completionNote } = z.object({
      id: taskId, status: z.enum(["OPEN", "DONE"]).optional(), assigneeId: taskId.nullable().optional(), dueOn: z.iso.date().nullable().optional(),
      completionNote: z.string().trim().max(1000).optional(),
    }).refine((data) => data.status !== undefined || data.assigneeId !== undefined || data.dueOn !== undefined).parse(await request.json());
    const previous = await prisma.actionTask.findFirst({ where: { id, spaceId: space.id } });
    if (!previous) throw new ApiError(404, "Task not found / 未找到任务");
    if (assigneeId && !await prisma.membership.findFirst({ where: { userId: assigneeId, spaceId: space.id, role: { in: ["OWNER", "ADMIN", "EDITOR"] }, user: { disabled: false } }, select: { id: true } })) {
      throw new ApiError(400, "Choose an active workspace member with edit access / 请选择当前空间有编辑权限的成员");
    }
    if (status === "DONE" && completionNote) await reviewContent({ userId: user.id, spaceId: space.id }, "savedText", "task_completion", completionNote, request.signal);
    const updated = await prisma.actionTask.updateMany({ where: { id, spaceId: space.id, updatedAt: previous.updatedAt }, data: {
      assigneeId, dueOn, status,
      ...(status === "DONE" ? { completedAt: previous.completedAt ?? new Date(), completionNote: completionNote || previous.completionNote } : {}),
      ...(status === "OPEN" ? { completedAt: null, completionNote: null } : {}),
    } });
    if (!updated.count) throw new ApiError(409, "Task changed, refresh and retry / 任务已更新，请刷新后重试");
    await audit(user.id, space.id, "task.update", { id, ...(status !== undefined ? { status } : {}), ...(assigneeId !== undefined ? { assigneeId } : {}), ...(dueOn !== undefined ? { dueOn } : {}) });
    return NextResponse.json({ ok: true });
  } catch (error) { return apiFailure(error); }
}
