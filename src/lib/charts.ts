import { monthKey } from "./ai/periods";
import { numericValue } from "./ai/tools";

export const chartTypes = ["bar", "line", "pie", "radar", "scatter", "heatmap", "funnel", "combo"] as const;
export const palettes = ["lagoon", "sunset", "iris"] as const;

export type ChartSettings = {
  title: string;
  type: typeof chartTypes[number];
  palette?: typeof palettes[number];
  secondary?: string;
  category: string;
  metric: string;
  aggregation: "sum" | "average" | "count" | "raw";
  groupByMonth?: boolean;
};

export type ChartRecommendation = ChartSettings & { reason: string };
export type CanvasChart = ChartSettings & { id: string; datasetId: string };

export function chartSignature(chart: ChartSettings) {
  return JSON.stringify([chart.type, chart.category, chart.metric, chart.aggregation, chart.groupByMonth === true, chart.secondary ?? null]);
}

export function normalizeChartRecommendations(value: unknown, columns: string[], numericColumns: string[]): ChartRecommendation[] {
  if (!Array.isArray(value)) return [];
  const signatures = new Set<string>();
  const recommendations: ChartRecommendation[] = [];
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const input = candidate as Record<string, unknown>;
    if (typeof input.title !== "string" || !input.title.trim() || typeof input.reason !== "string" || !input.reason.trim()) continue;
    const type = chartTypes.find((item) => item === input.type);
    if (!type) continue;
    if (input.aggregation !== "sum" && input.aggregation !== "average" && input.aggregation !== "count" && input.aggregation !== "raw") continue;
    if (typeof input.category !== "string" || !columns.includes(input.category)) continue;
    const metric = input.aggregation === "count" ? "" : input.metric;
    if (typeof metric !== "string" || (input.aggregation !== "count" && !numericColumns.includes(metric))) continue;
    const chart: ChartRecommendation = {
      title: input.title.trim().slice(0, 120),
      reason: input.reason.trim().slice(0, 1200),
      type,
      category: input.category,
      metric,
      aggregation: input.aggregation,
      ...(input.groupByMonth === true ? { groupByMonth: true } : {}),
      ...((type === "combo" || type === "heatmap") && typeof input.secondary === "string" ? { secondary: input.secondary } : {}),
    };
    if (!chartMatchesColumns(chart, columns, numericColumns)) continue;
    const signature = chartSignature(chart);
    if (signatures.has(signature)) continue;
    signatures.add(signature);
    recommendations.push(chart);
    if (recommendations.length === 5) break;
  }
  return recommendations;
}

export function chartsForDataset(charts: CanvasChart[], datasetId: string) {
  return datasetId ? charts.filter((chart) => chart.datasetId === datasetId) : [];
}

export function validChartShape(chart: Omit<ChartSettings, "title">) {
  if (!chart.category || (chart.aggregation !== "count" && !chart.metric)) return false;
  if (chart.type === "scatter") return chart.aggregation === "raw" && !chart.groupByMonth && chart.category !== chart.metric;
  if (chart.aggregation === "raw") return false;
  if (chart.type === "heatmap") return !!chart.secondary && chart.secondary !== chart.category;
  if (chart.type === "combo") return !!chart.secondary && chart.secondary !== chart.metric && chart.aggregation !== "count";
  return true;
}

export function chartMatchesColumns(chart: ChartSettings, columns: string[], numeric = columns) {
  if (!validChartShape(chart) || !columns.includes(chart.category)) return false;
  if (chart.aggregation !== "count" && (!columns.includes(chart.metric) || !numeric.includes(chart.metric))) return false;
  if (chart.type === "scatter") return numeric.includes(chart.category);
  if (chart.type === "combo" || chart.type === "heatmap") {
    return columns.includes(chart.secondary!) && (chart.type === "heatmap" || numeric.includes(chart.secondary!));
  }
  return true;
}

export function normalizeCanvasCharts(value: unknown, fallbackDatasetId: string): CanvasChart[] {
  if (!Array.isArray(value)) return [];
  const charts: CanvasChart[] = [];
  const ids = new Set<string>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const input = candidate as Record<string, unknown>;
    if (typeof input.id !== "string" || !input.id.trim() || ids.has(input.id.trim())) continue;
    if (typeof input.title !== "string" || !input.title.trim()) continue;
    const type = chartTypes.find((item) => item === input.type);
    if (!type) continue;
    if (typeof input.category !== "string" || !input.category.trim()) continue;
    if (input.aggregation !== "sum" && input.aggregation !== "average" && input.aggregation !== "count" && input.aggregation !== "raw") continue;
    const metric = typeof input.metric === "string" ? input.metric.trim() : "";
    if (input.aggregation !== "count" && !metric) continue;
    const datasetId = typeof input.datasetId === "string" && input.datasetId.trim() ? input.datasetId.trim() : fallbackDatasetId;
    if (!datasetId) continue;
    const palette = palettes.find((item) => item === input.palette);
    const chart: CanvasChart = {
      id: input.id.trim(), title: input.title.trim().slice(0, 120), type, category: input.category.trim(),
      metric: input.aggregation === "count" ? "" : metric, aggregation: input.aggregation, datasetId,
      ...(input.groupByMonth === true ? { groupByMonth: true } : {}),
      ...(palette ? { palette } : {}),
      ...((type === "heatmap" || type === "combo") && typeof input.secondary === "string" ? { secondary: input.secondary.trim() } : {}),
    };
    if (!validChartShape(chart)) continue;
    ids.add(chart.id);
    charts.push(chart);
    if (charts.length === 30) break;
  }
  return charts;
}

export function importChartRecommendations(charts: CanvasChart[], recommendations: ChartRecommendation[], createId: () => string, datasetId: string) {
  const signatures = new Set(chartsForDataset(charts, datasetId).map(chartSignature));
  const added: CanvasChart[] = [];
  for (const recommendation of recommendations) {
    if (charts.length + added.length >= 30) break;
    const signature = chartSignature(recommendation);
    if (signatures.has(signature)) continue;
    signatures.add(signature);
    const { title, type, category, metric, aggregation, groupByMonth, secondary } = recommendation;
    added.push({
      id: createId(), title, type, category, metric, aggregation, datasetId,
      ...(groupByMonth ? { groupByMonth } : {}), ...(secondary ? { secondary } : {}),
    });
  }
  return { charts: [...charts, ...added], added };
}

type Row = Record<string, unknown>;
export type ChartFilter = { column: string; kind: "category" | "month" | "number"; value: string | null };

function dimension(value: unknown) {
  if (typeof value === "string") return value.trim() || null;
  return typeof value === "number" || typeof value === "boolean" ? String(value) : null;
}

export function matchesFilters(row: Row, filters: ChartFilter[]) {
  return filters.every(({ column, kind, value }) => {
    const raw = row[column];
    if (kind === "month") return value !== null && monthKey(raw) === value;
    if (kind === "number") {
      const expected = numericValue(value);
      return expected !== null && numericValue(raw) === expected;
    }
    return dimension(raw) === value;
  });
}

function displayLabels(keys: (string | null)[], missing: string) {
  const used = new Set(keys);
  let fallback = missing;
  for (let i = 2; used.has(fallback); i++) fallback = missing + " (" + i + ")";
  return keys.map((key) => key ?? fallback);
}

type Stat = { sum: number; count: number };
function record(stat: Stat, value: number | null) {
  if (value === null) return;
  stat.sum += value;
  stat.count++;
}

function result(stat: Stat, chart: ChartSettings) {
  if (!stat.count || !Number.isFinite(stat.sum)) return null;
  if (chart.aggregation === "average") return stat.sum / stat.count;
  return chart.groupByMonth && chart.aggregation === "sum" ? Math.round(stat.sum * 100) / 100 : stat.sum;
}

function monthIndex(key: string) {
  return Number(key.slice(0, 4)) * 12 + Number(key.slice(5)) - 1;
}
function monthName(index: number) {
  return String(Math.floor(index / 12)).padStart(4, "0") + "-" + String(index % 12 + 1).padStart(2, "0");
}

function bucket(key: string | null, other: string | null) {
  return { key, other, primary: { sum: 0, count: 0 }, secondary: { sum: 0, count: 0 }, rows: 0 };
}

export function chartSeries(rows: Row[], chart: ChartSettings, limit = 200, missing = "—") {
  const groups = new Map<string, ReturnType<typeof bucket>>();
  const scatter = chart.type === "scatter";
  const heat = chart.type === "heatmap";
  const combo = chart.type === "combo";
  let excludedDates = 0;
  let pairs = 0;
  for (const row of rows) {
    const value = chart.aggregation === "count" ? 1 : numericValue(row[chart.metric]);
    if (scatter) {
      const x = numericValue(row[chart.category]);
      if (x === null || value === null) continue;
      pairs++;
      if (pairs > limit) continue;
      const point = bucket(String(x), null);
      record(point.primary, value);
      point.rows = 1;
      groups.set(String(pairs), point);
      continue;
    }
    const key = chart.groupByMonth ? monthKey(row[chart.category]) : dimension(row[chart.category]);
    if (chart.groupByMonth && key === null) { excludedDates++; continue; }
    const other = heat ? dimension(row[chart.secondary!]) : null;
    const id = JSON.stringify([key, other]);
    const group = groups.get(id) ?? bucket(key, other);
    group.rows++;
    record(group.primary, value);
    if (combo) record(group.secondary, numericValue(row[chart.secondary!]));
    groups.set(id, group);
  }

  let points = [...groups.values()];
  if (chart.groupByMonth || chart.type === "line" || combo) {
    const collator = new Intl.Collator(undefined, { numeric: true });
    points.sort((a, b) => collator.compare(a.key ?? "", b.key ?? ""));
  }
  let total = scatter ? pairs : points.length;
  // Keep the calendar axis continuous even for months without a single valid metric.
  const monthlyLabels = (chart.type === "line" || combo)
    && points.every(({ key }) => key !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(key));
  if ((chart.groupByMonth || monthlyLabels) && !heat && points.length) {
    const start = monthIndex(points[0].key!);
    total = monthIndex(points.at(-1)!.key!) - start + 1;
    points = Array.from({ length: Math.min(total, limit) }, (_, offset) => {
      const key = monthName(start + offset);
      return groups.get(JSON.stringify([key, null])) ?? bucket(key, null);
    });
  }
  const shown = points.slice(0, limit);
  const keys = shown.map((point) => point.key);
  const otherKeys = heat ? shown.map((point) => point.other) : [];
  return {
    labels: displayLabels(keys, missing), keys,
    values: shown.map((point) => result(point.primary, chart)),
    counts: shown.map((point) => point.primary.count),
    sizes: shown.map((point) => point.rows),
    otherKeys, otherLabels: displayLabels(otherKeys, missing),
    secondValues: combo ? shown.map((point) => result(point.secondary, chart)) : [],
    secondCounts: combo ? shown.map((point) => point.secondary.count) : [],
    groups: total, rowCount: rows.length, excludedDates,
  };
}

export type ChartSeries = ReturnType<typeof chartSeries>;

export function chartData(rows: Row[], chart: ChartSettings) {
  const { labels, values } = chartSeries(rows, chart, Infinity);
  return { labels, values };
}

export function pointFilters(chart: ChartSettings, data: ChartSeries, index: number): ChartFilter[] {
  if (!data.sizes[index]) return [];
  if (chart.type === "scatter") return [
    { column: chart.category, kind: "number", value: data.keys[index] },
    { column: chart.metric, kind: "number", value: String(data.values[index]) },
  ];
  const filters: ChartFilter[] = [{ column: chart.category, kind: chart.groupByMonth ? "month" : "category", value: data.keys[index] }];
  if (chart.type === "heatmap") filters.push({ column: chart.secondary!, kind: "category", value: data.otherKeys[index] });
  return filters;
}

export function reorderCharts(charts: CanvasChart[], source: string, target: string) {
  const from = charts.find((chart) => chart.id === source);
  if (!from || source === target) return charts;
  const scoped = chartsForDataset(charts, from.datasetId);
  const to = scoped.findIndex((chart) => chart.id === target);
  if (to < 0) return charts;
  scoped.splice(scoped.indexOf(from), 1);
  scoped.splice(to, 0, from);
  let i = 0;
  return charts.map((chart) => chart.datasetId === from.datasetId ? scoped[i++] : chart);
}
