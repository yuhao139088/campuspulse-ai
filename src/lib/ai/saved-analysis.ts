import { ApiError } from "../errors";
import { prisma } from "../prisma";

import { normalizeAnalysisResult } from "./analysis-result";
import type { AnalysisContext } from "./comparison-types";

export function sourceIds(primary: string, result: unknown) {
  const ids = result && typeof result === "object" && "datasetIds" in result ? result.datasetIds : undefined;
  if (ids === undefined) return [primary];
  if (!Array.isArray(ids) || !ids.length || ids.length > 4 || ids[0] !== primary || new Set(ids).size !== ids.length || !ids.every(id => typeof id === "string" && id)) {
    throw new ApiError(409, "Invalid analysis sources / 分析来源无效");
  }
  return ids as string[];
}

export async function readySources(spaceId: string, ids: string[]) {
  const count = await prisma.dataset.count({ where: { spaceId, status: "READY", id: { in: ids } } });
  if (count !== ids.length) throw new ApiError(409, "One or more datasets are unavailable / 部分数据集不可用或尚未就绪");
}

export function followUpContext(analysis: { id: string; prompt: string; answer: string; result: unknown }): AnalysisContext {
  const result = normalizeAnalysisResult(analysis.result);
  const comparison = result.comparisons?.length === 1 ? result.comparisons[0] : undefined;
  return {
    id: analysis.id, prompt: analysis.prompt.slice(0, 500), answer: result.comparisons?.length ? analysis.answer.split("\n\n").slice(2).join("\n").slice(0, 600) : analysis.answer.slice(0, 600),
    metric: comparison?.metric ?? result.period?.metric ?? (result.verifiedFigures?.length === 1 && result.verifiedFigures[0].kind === "aggregate" ? result.verifiedFigures[0].fields[0] : undefined),
    month: comparison?.sources[0].timeline?.focus ?? result.period?.periods.at(-1)?.month,
  };
}

export async function workspaceAnalysis(spaceId: string, id: string, datasetId?: string) {
  const analysis = await prisma.analysis.findFirst({
    where: { id, dataset: { spaceId } },
    include: { dataset: { select: { id: true, name: true } } },
  });
  if (!analysis?.dataset) throw new ApiError(404, "Analysis not found / 未找到这条分析");
  if (datasetId && datasetId !== analysis.dataset.id) throw new ApiError(409, "Analysis belongs to another dataset / 分析与所选数据集不一致");
  const ids = sourceIds(analysis.dataset.id, analysis.result);
  if (ids.length > 1) await readySources(spaceId, ids);
  return { ...analysis, dataset: analysis.dataset };
}
