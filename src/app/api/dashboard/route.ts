import { NextResponse } from "next/server";
import { workspaceAccess, apiFailure } from "@/lib/access";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const { user, space, role } = await workspaceAccess();
    const [datasets, analyses, reports, tasks, logs, datasetStats, analysisCount, reportCount] = await Promise.all([
      prisma.dataset.findMany({ where: { spaceId: space.id }, select: { id: true, name: true, rowCount: true, status: true }, orderBy: { updatedAt: "desc" }, take: 8 }),
      prisma.analysis.findMany({ where: { dataset: { spaceId: space.id } }, select: { id: true, prompt: true }, orderBy: { createdAt: "desc" }, take: 5 }),
      prisma.report.findMany({ where: { spaceId: space.id }, select: { id: true, title: true }, orderBy: { updatedAt: "desc" }, take: 5 }),
      prisma.actionTask.findMany({ where: { spaceId: space.id }, orderBy: { createdAt: "desc" }, take: 20 }),
      prisma.auditLog.findMany({ where: { spaceId: space.id }, orderBy: { createdAt: "desc" }, take: 10 }),
      prisma.dataset.aggregate({ where: { spaceId: space.id, status: "READY" }, _avg: { healthScore: true }, _count: true }),
      prisma.analysis.count({ where: { dataset: { spaceId: space.id } } }),
      prisma.report.count({ where: { spaceId: space.id } }),
    ]);
    const health = datasetStats._avg.healthScore;
    return NextResponse.json({ user: { name: user.name, email: user.email }, space, role, datasets, analyses, reports, tasks, logs, counts: { datasets: datasetStats._count, analyses: analysisCount, reports: reportCount }, health: health === null ? null : Math.round(health) });
  } catch (error) { return apiFailure(error); }
}
