import { ApiError } from "../errors";
import { prisma } from "../prisma";

export async function workspaceAnalysis(spaceId: string, id: string, datasetId?: string) {
  const analysis = await prisma.analysis.findFirst({
    where: { id, dataset: { spaceId } },
    include: { dataset: { select: { id: true, name: true } } },
  });
  if (!analysis?.dataset) throw new ApiError(404, "Analysis not found / 未找到这条分析");
  if (datasetId && datasetId !== analysis.dataset.id) throw new ApiError(409, "Analysis belongs to another dataset / 分析与所选数据集不一致");
  return { ...analysis, dataset: analysis.dataset };
}
