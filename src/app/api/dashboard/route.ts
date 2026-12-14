import { auditEntries } from "@/lib/audit-entries";
import { NextResponse } from "next/server";
import { z } from "zod";
import { workspaceAccess, apiFailure } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { demoDatasets } from "@/lib/demo-data";

const pageSize = 10;
const options = z.object({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  status: z.enum(["OPEN", "DONE"]).optional(),
  task: z.string().min(1).max(100).optional(),
  section: z.literal("tasks").optional(),
});
const headers = { "Cache-Control": "private, no-store" };

async function taskPage(spaceId: string, { task, page, status }: z.infer<typeof options>) {
  const where = { spaceId, ...(task && { id: task }), ...(status && { status }) };
  const [tasks, total, memberships] = await Promise.all([
    prisma.actionTask.findMany({
      where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: pageSize, skip: (page - 1) * pageSize,
      select: { id: true, title: true, status: true, analysisId: true, assigneeId: true, dueOn: true, completionNote: true },
    }),
    prisma.actionTask.count({ where }),
    prisma.membership.findMany({
      where: { spaceId, role: { in: ["OWNER", "ADMIN", "EDITOR"] }, user: { disabled: false } },
      select: { user: { select: { id: true, name: true } } },
    }),
  ]);
  return { tasks, total, page, pageSize, members: memberships.map(({ user }) => user) };
}

export async function GET(request: Request) {
  try {
    const { user, space, role, membershipRole } = await workspaceAccess();
    const query = options.parse(Object.fromEntries(new URL(request.url).searchParams));
    const identity = { role: membershipRole, canEdit: !user.demo && ["OWNER", "ADMIN", "EDITOR"].includes(role) };
    const summary = { user: { id: user.id, name: user.name }, space: { id: space.id, name: space.name } };
    if (user.demo) {
      const empty = { tasks: [], members: [], page: 1, pageSize, total: 0, ...identity };
      const ready = demoDatasets.filter(({ status }) => status === "READY");
      return NextResponse.json(query.section ? empty : {
        ...summary, ...empty, datasets: demoDatasets, analyses: [], reports: [], logs: [],
        counts: { datasets: ready.length, analyses: 0, reports: 0 }, health: null,
      }, { headers });
    }
    if (query.section) return NextResponse.json({ ...identity, ...await taskPage(space.id, query) }, { headers });

    const [board, datasets, analyses, reports, logs, datasetStats, analysisCount, reportCount] = await Promise.all([
      taskPage(space.id, query),
      prisma.dataset.findMany({ where: { spaceId: space.id }, select: { id: true, name: true, rowCount: true, status: true }, orderBy: { updatedAt: "desc" }, take: 8 }),
      prisma.analysis.findMany({ where: { dataset: { spaceId: space.id } }, select: { id: true, prompt: true }, orderBy: { createdAt: "desc" }, take: 5 }),
      prisma.report.findMany({ where: { spaceId: space.id }, select: { id: true, title: true }, orderBy: { updatedAt: "desc" }, take: 5 }),
      prisma.auditLog.findMany({ where: { spaceId: space.id }, orderBy: { createdAt: "desc" }, take: 10 }),
      prisma.dataset.aggregate({ where: { spaceId: space.id, status: "READY" }, _avg: { healthScore: true }, _count: true }),
      prisma.analysis.count({ where: { dataset: { spaceId: space.id } } }),
      prisma.report.count({ where: { spaceId: space.id } }),
    ]);
    const health = datasetStats._avg.healthScore;
    return NextResponse.json({
      ...summary, ...identity, ...board, datasets, analyses, reports, logs: await auditEntries(logs, "recent", space),
      counts: { datasets: datasetStats._count, analyses: analysisCount, reports: reportCount },
      health: health === null ? null : Math.round(health),
    }, { headers });
  } catch (error) { return apiFailure(error); }
}
