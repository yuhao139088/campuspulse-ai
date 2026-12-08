import { NextResponse } from "next/server";
import { z } from "zod";
import { apiFailure, ApiError, workspaceAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { chartData, chartMatchesColumns } from "@/lib/charts";
import { inspectDataset, type DataRow } from "@/lib/ai/tools";

const input = z.object({
  dataset: z.string().min(1).max(100), type: z.enum(["bar", "line", "pie"]), category: z.string().min(1),
  metric: z.string(), aggregation: z.enum(["sum", "average", "count"]), month: z.literal("1").optional(),
});
const limit = 200;

export async function GET(request: Request) {
  try {
    const { space } = await workspaceAccess();
    const { dataset: id, month, ...fields } = input.parse(Object.fromEntries(new URL(request.url).searchParams));
    const dataset = await prisma.dataset.findFirst({ where: { id, spaceId: space.id, status: "READY" }, select: { id: true, rowCount: true } });
    if (!dataset) throw new ApiError(404, "Ready dataset not found / 未找到就绪的数据集");
    const evidence = await prisma.evidence.findFirst({ where: { datasetId: id, kind: { in: ["OCR", "TABLE"] } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { content: true } });
    const data = evidence?.content as { rows?: DataRow[]; columns?: string[]; profile?: { numericColumns?: string[] } } | undefined;
    const rows = data?.rows ?? [];
    const chart = { title: "", ...fields, groupByMonth: month === "1" };
    const numericColumns = fields.aggregation === "count" ? [] : data?.profile?.numericColumns ?? inspectDataset(rows).numericColumns;
    if (!chartMatchesColumns(chart, data?.columns ?? []) || (fields.aggregation !== "count" && !numericColumns.includes(fields.metric))) throw new ApiError(400, "Chart fields do not match this dataset / 图表字段与当前数据集不匹配");
    const { labels, values } = chartData(rows, chart);
    if (fields.type === "pie" && labels.length > limit) throw new ApiError(422, "Too many groups for a full pie chart. Choose a field with fewer categories. / 分类太多，无法完整显示饼图，请选择分类更少的字段。");
    return NextResponse.json({ datasetId: id, labels: labels.slice(0, limit), values: values.slice(0, limit), groups: labels.length, rowCount: rows.length }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiFailure(error); }
}
