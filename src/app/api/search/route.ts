import { NextResponse } from "next/server";
import { apiFailure, ApiError, workspaceAccess } from "@/lib/access";
import { demoDatasets } from "@/lib/demo-data";
import { prisma } from "@/lib/prisma";

const take = 6;
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    const { space, user } = await workspaceAccess();
    const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
    if (query.length > 100 || query.includes("\0")) throw new ApiError(400, "Invalid search / 搜索内容无效");
    if (!query) return NextResponse.json({ results: [] }, { headers });
    if (user.demo) {
      const results = demoDatasets.filter(({ name }) => name.toLowerCase().includes(query.toLowerCase()))
        .slice(0, take).map(({ id, name }) => ({ kind: "dataset", id, label: name }));
      return NextResponse.json({ results }, { headers });
    }

    // PostgreSQL LIKE treats these characters as wildcards or escapes.
    const match = { contains: query.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
    const scope = { spaceId: space.id };
    const latest = [{ updatedAt: "desc" }, { id: "desc" }] as const;
    const [datasets, analyses, reports, tasks] = await Promise.all([
      prisma.dataset.findMany({ where: { ...scope, name: match }, select: { id: true, name: true }, orderBy: [...latest], take }),
      prisma.analysis.findMany({ where: { dataset: scope, prompt: match }, select: { id: true, prompt: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take }),
      prisma.report.findMany({ where: { ...scope, title: match }, select: { id: true, title: true }, orderBy: [...latest], take }),
      prisma.actionTask.findMany({ where: { ...scope, title: match }, select: { id: true, title: true }, orderBy: [...latest], take }),
    ]);
    const results = [
      ...datasets.map(({ id, name }) => ({ kind: "dataset", id, label: name })),
      ...analyses.map(({ id, prompt }) => ({ kind: "analysis", id, label: prompt })),
      ...reports.map(({ id, title }) => ({ kind: "report", id, label: title })),
      ...tasks.map(({ id, title }) => ({ kind: "task", id, label: title })),
    ];
    return NextResponse.json({ results }, { headers });
  } catch (error) { return apiFailure(error); }
}
