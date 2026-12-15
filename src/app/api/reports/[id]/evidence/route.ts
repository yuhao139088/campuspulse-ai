import { z } from "zod";
import { workspaceAccess, apiFailure, ApiError } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { workspaceAnalysis } from "@/lib/ai/saved-analysis";
import { normalizeAnalysisResult } from "@/lib/ai/analysis-result";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { space } = await workspaceAccess();
    const { id } = await context.params;
    const index = z.coerce.number().int().min(0).max(1000000).default(0);
    const { group, page } = z.object({ group: index, page: index }).parse(Object.fromEntries(new URL(request.url).searchParams));
    const report = await prisma.report.findFirst({ where: { id, spaceId: space.id }, select: { datasetId: true, content: true } });
    if (!report?.datasetId) throw new ApiError(404, "Source unavailable / 来源不可用");
    const datasetId = report.datasetId;
    const content = report.content as { analysisId?: string; analysis?: unknown; rows?: number[]; field?: string; sourceVersion?: number };
    let raw = content.analysis;
    if (content.analysisId) {
      raw = await workspaceAnalysis(space.id, content.analysisId, datasetId).then((analysis) => analysis.result).catch((problem) => {
        if (problem instanceof ApiError && problem.status === 404) return content.analysis;
        throw problem;
      });
    }
    const result = normalizeAnalysisResult(raw);
    const groups = [
      ...(content.rows ? [{ label: content.field || "Σ", datasetId, rows: content.rows, count: content.rows.length }] : []),
      ...(result.period?.periods.map(p => ({ label: p.month, datasetId, rows: p.rowNumbers, count: p.rowEvidenceVerified ? p.numericCount ?? p.rowCount : p.rowCount })) ?? []),
      ...(result.verifiedFigures?.map(f => ({ label: [...f.fields, f.group].filter(Boolean).join(" / "), datasetId, rows: f.rowNumbers, count: f.count })) ?? []),
      ...(result.comparisons?.flatMap(c => c.sources.map(s => ({ label: s.name + " · " + c.metric, datasetId: s.id, rows: s.rowNumbers, count: s.count }))) ?? []),
    ];
    const item = groups[group];
    if (item && !await prisma.dataset.findFirst({ where: { id: item.datasetId, spaceId: space.id, status: "READY" }, select: { id: true } })) {
      throw new ApiError(404, "Source unavailable / 来源不可用");
    }
    const rows = [...new Set(item?.rows ?? [])];
    return Response.json({ groups: groups.map(g => g.label), datasetId: item?.datasetId, version: item ? result.sourceVersions?.[item.datasetId] ?? content.sourceVersion : undefined, stored: rows.length, count: item?.count ?? 0,
      rows: rows.slice(page * 50, page * 50 + 50) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiFailure(error); }
}
