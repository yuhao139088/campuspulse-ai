import { NextResponse } from "next/server";
import { z } from "zod";
import { apiFailure, ApiError, workspaceAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { chartSeries, chartMatchesColumns, matchesFilters, type ChartFilter } from "@/lib/charts";
import { inspectDataset, type DataRow } from "@/lib/ai/tools";
import { chartFields, chartQuery } from "../schema";

const datasetId = z.string().min(1).max(100);
const input = chartFields.extend({ dataset: datasetId, month: z.literal("1").optional() });
const batch = z.object({
  dataset: datasetId,
  charts: z.array(chartQuery).min(1).max(30),
  filters: z.array(z.object({
    column: z.string().min(1),
    kind: z.enum(["category", "number", "month"]),
    value: z.string().max(65536).nullable(),
  })).max(30).default([]),
  locale: z.enum(["zh", "en"]).default("zh"),
});
const limit = 200;
const headers = { "Cache-Control": "private, no-store" };

async function summarize(spaceId: string, id: string, fields: z.infer<typeof chartQuery>[], filters: ChartFilter[], missing: string) {
  const dataset = await prisma.dataset.findFirst({ where: { id, spaceId, status: "READY" }, select: { id: true } });
  if (!dataset) throw new ApiError(404, "Ready dataset not found / 未找到就绪的数据集");
  const evidence = await prisma.evidence.findFirst({
    where: { datasetId: id, kind: { in: ["OCR", "TABLE"] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { content: true },
  });
  const data = evidence?.content as { version?: number; rows?: DataRow[]; columns?: string[]; profile?: { numericColumns?: string[] } } | undefined;
  const rows = data?.rows ?? [];
  const columns = data?.columns ?? [];
  const numeric = data?.profile?.numericColumns ?? inspectDataset(rows).numericColumns;
  const charts = fields.map((field) => ({ ...field, title: "" }));
  if (filters.some((filter) => !columns.includes(filter.column) || (filter.kind === "number" && !numeric.includes(filter.column)))
    || charts.some((chart) => !chartMatchesColumns(chart, columns, numeric))) {
    throw new ApiError(400, "Chart fields do not match this dataset / 图表字段与当前数据集不匹配");
  }
  const rowNumbers: number[] = [];
  const selected = !filters.length ? rows : rows.filter((row, index) => {
    if (!matchesFilters(row, filters)) return false;
    if (rowNumbers.length < 50) rowNumbers.push(index + 1);
    return true;
  });
  return {
    datasetId: id, version: data?.version ?? 1, rowNumbers, rowCount: selected.length,
    series: charts.map((chart) => chartSeries(selected, chart, limit, missing)),
  };
}

export async function GET(request: Request) {
  try {
    const { space } = await workspaceAccess();
    const { dataset: id, month, ...fields } = input.parse(Object.fromEntries(new URL(request.url).searchParams));
    const chart = chartQuery.parse({ ...fields, groupByMonth: month === "1" });
    const { series: [series] } = await summarize(space.id, id, [chart], [], "—");
    if (fields.type === "pie" && series.groups > limit) throw new ApiError(422, "Too many groups for a full pie chart. Choose a field with fewer categories. / 分类太多，无法完整显示饼图，请选择分类更少的字段。");
    return NextResponse.json({ datasetId: id, ...series }, { headers });
  } catch (error) { return apiFailure(error); }
}

export async function POST(request: Request) {
  try {
    const { space } = await workspaceAccess();
    const { dataset, charts, filters, locale } = batch.parse(await request.json().catch(() => null));
    const result = await summarize(space.id, dataset, charts, filters, locale === "zh" ? "（缺失）" : "(Missing)");
    return NextResponse.json(result, { headers });
  } catch (error) { return apiFailure(error); }
}
