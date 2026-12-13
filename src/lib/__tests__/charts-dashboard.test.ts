import { describe, expect, it } from "vitest";
import { chartData, chartSeries, chartSignature, chartMatchesColumns, matchesFilters, normalizeCanvasCharts, normalizeChartRecommendations, importChartRecommendations, pointFilters, reorderCharts, type CanvasChart } from "../charts";
import { canvasConfig } from "@/app/api/canvas/schema";

const chart: CanvasChart = { id: "one", datasetId: "ds", title: "Amount", type: "line", category: "date", metric: "amount", aggregation: "sum", groupByMonth: true };
const rows = [
  { date: "2027年2月", group: "—", city: "X", amount: 0, qty: "8" },
  { date: "2026-11-29", group: null, city: "Y", amount: "1,280", qty: "15%" },
  { date: "2026-11", group: " ", city: "Y", amount: 600, qty: null },
  { date: "2027/1/2", group: "(Missing)", city: "Z", amount: "no", qty: 1 },
  { date: "2027-02-30", group: "(Missing) (2)", city: "X", amount: 55, qty: 4 },
];

describe("calendar and missing categories", () => {
  it("keeps gaps, invalid metrics and real zeros distinct across a year boundary", () => {
    const result = chartSeries(rows, chart);
    expect(result).toMatchObject({
      labels: ["2026-11", "2026-12", "2027-01", "2027-02"],
      values: [1880, null, null, 0], counts: [2, 0, 0, 1], sizes: [2, 0, 1, 1], excludedDates: 1,
    });
    expect(pointFilters(chart, result, 1)).toEqual([]);
    expect(rows.filter((row) => matchesFilters(row, pointFilters(chart, result, 0)))).toEqual(rows.slice(1, 3));
    expect(chartSeries(rows, { ...chart, metric: "", aggregation: "count" }).values).toEqual([2, null, 1, 1]);
    expect(chartSeries(rows, chart, 2)).toMatchObject({ groups: 4, values: [1880, null] });
  });

  it("keeps legacy month lines discontinuous without regrouping daily labels", () => {
    const settings = { ...chart, groupByMonth: false };
    expect(chartData([{ date: "2026-10", amount: 1 }, { date: "2026-12", amount: 2 }], settings))
      .toEqual({ labels: ["2026-10", "2026-11", "2026-12"], values: [1, null, 2] });
    expect(chartData([{ date: "2026-10-01", amount: 1 }, { date: "2026-12-02", amount: 2 }], settings).values).toEqual([1, 2]);
  });

  it("round trips null, dash and literal localized labels independently", () => {
    const settings = { ...chart, type: "bar", category: "group", groupByMonth: false } as const;
    for (const label of ["—", "(Missing)"]) {
      const result = chartSeries(rows, settings, 200, label);
      expect(new Set(result.labels).size).toBe(4);
      expect(result.keys).toEqual(["—", null, "(Missing)", "(Missing) (2)"]);
      expect(result.values).toEqual([0, 1880, null, 55]);
      expect(rows.filter((row) => matchesFilters(row, pointFilters(settings, result, 1)))).toEqual(rows.slice(1, 3));
      expect(rows.filter((row) => matchesFilters(row, pointFilters(settings, result, 0)))).toEqual([rows[0]]);
    }
  });
});

describe("chart extensions", () => {
  it("retains both metrics and month grouping when importing a valid combination", () => {
    const suggestion = { ...chart, reason: "Compare", type: "combo", secondary: "qty" };
    const valid = normalizeChartRecommendations([suggestion, { ...suggestion, secondary: "city" }], ["date", "amount", "qty", "city"], ["amount", "qty"]);
    expect(valid).toHaveLength(1);
    const { added } = importChartRecommendations([], valid, () => "new", "chosen");
    expect(added).toEqual([{ ...chart, type: "combo", secondary: "qty", id: "new", datasetId: "chosen" }]);
  });

  it("uses two independent denominators and preserves the same timeline", () => {
    const combo = { ...chart, type: "combo", aggregation: "average", secondary: "qty" } as const;
    expect(chartSeries(rows, combo)).toMatchObject({
      values: [940, null, null, 0], secondValues: [0.15, null, 1, 8], secondCounts: [1, 0, 1, 1],
    });
    expect(chartSignature(combo)).not.toBe(chartSignature({ ...combo, secondary: "other" }));
  });

  it("counts complete pairs without merging coincident points or clipping the total", () => {
    const scatter = { ...chart, category: "qty", type: "scatter", groupByMonth: false, aggregation: "raw" } as const;
    const source = [...rows, rows[1]];
    const result = chartSeries(source, scatter);
    expect(result.values).toEqual([0, 1280, 55, 1280]);
    expect(result.labels).toEqual(["8", "0.15", "4", "0.15"]);
    expect(source.filter((row) => matchesFilters(row, pointFilters(scatter, result, 1)))).toEqual([rows[1], rows[1]]);
    expect(chartSeries(source, scatter, 2)).toMatchObject({ groups: 4, values: [0, 1280] });
  });

  it("groups heatmap cells by both dimensions without delimiter collisions", () => {
    const heat = { ...chart, category: "group", type: "heatmap", secondary: "city", groupByMonth: false } as const;
    const source = [...rows, { group: "X|Y", city: "Z", amount: 3 }, { group: "X", city: "Y|Z", amount: 4 }];
    const result = chartSeries(source, heat);
    expect(result.values).toEqual([0, 1880, null, 55, 3, 4]);
    expect(result.otherLabels).toEqual(["X", "Y", "Z", "X", "Z", "Y|Z"]);
    expect(source.filter((row) => matchesFilters(row, pointFilters(heat, result, 4)))).toEqual([source[5]]);
    expect(chartMatchesColumns(heat, ["group", "amount"])).toBe(false);
  });

  it("preserves chart options across save and load, rejects invalid shapes", () => {
    const charts = [
      chart, { ...chart, id: "radar", type: "radar", palette: "iris" },
      { ...chart, id: "funnel", type: "funnel" },
      { ...chart, id: "combo", type: "combo", secondary: "qty" },
      { ...chart, id: "heatmap", type: "heatmap", secondary: "group" },
      { ...chart, id: "scatter", type: "scatter", category: "qty", aggregation: "raw", groupByMonth: undefined },
    ];
    const saved = canvasConfig.parse({ chartType: chart.id, components: charts.map((item) => item.id), dashboard: true, charts });
    expect(normalizeCanvasCharts(saved.charts, "")).toEqual(charts);
    for (const bad of [{ type: "combo" }, { type: "heatmap", secondary: "date" }, { type: "scatter" }, { palette: "unknown" }]) {
      expect(canvasConfig.safeParse({ ...saved, charts: [{ ...chart, ...bad }] }).success).toBe(false);
    }
  });

  it("reorders only the active dataset and keeps the other slots intact", () => {
    const before = [chart, { ...chart, id: "other", datasetId: "elsewhere" }, { ...chart, id: "two" }, { ...chart, id: "three" }];
    expect(reorderCharts(before, "one", "three").map((item) => item.id)).toEqual(["two", "other", "three", "one"]);
    expect(reorderCharts(before, "one", "other")).toBe(before);
    expect(before[0]).toBe(chart);
  });
});
