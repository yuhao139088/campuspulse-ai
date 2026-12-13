import { describe, expect, it } from "vitest";
import { compareSources, comparisonBrief, offsetMonth } from "../comparison";
import { normalizeAnalysisResult } from "../analysis-result";
import { analyzePeriods } from "../periods";
import { recheckFigure, recheckPeriods } from "../recheck";
import { boundedToolOutput } from "../verified-answer";
import type { DataRow } from "../tools";

const source = (rows: DataRow[], id = "a") => ({ dataset: { id, name: id + ".csv" }, rows });
const history = [
  { month: "2025-01", sales: 50 },
  { month: "2025-11", sales: 80 },
  { month: "2025-12", sales: 100 },
  { month: "2026-01", sales: 90 },
  { month: "2026-01", sales: 30 },
  { month: "invalid", sales: 0 },
];
describe("analysis regression cases", () => {
  it("uses calendar baselines and fits the next month across a year boundary", () => {
    expect(offsetMonth("2026-01", -1)).toBe("2025-12");
    const item = compareSources([source(history)], "sales 2026-01 环比同比预测")[0].sources[0];
    expect(item.timeline).toMatchObject({
      focus: "2026-01", current: 120, excludedRows: 1,
      mom: { month: "2025-12", value: 100, percent: 20 },
      yoy: { month: "2025-01", value: 50, percent: 140 },
      forecast: { month: "2026-02", value: 140 },
    });
    expect(item.timeline?.months.at(-1)?.rowNumbers).toEqual([4, 5]);
  });

  it("aligns sources to a shared focus, with separate local row identities", () => {
    const comparisons = compareSources([source(history), source([{ month: "2025-11", sales: 250 }], "b")], "sales");
    expect(comparisons[0].sources[1]).toMatchObject({ difference: -100, count: 1, rowNumbers: [1], timeline: { focus: "2026-01", current: null, forecast: { value: null } } });
    expect(normalizeAnalysisResult({ comparisons }).comparisons).toEqual(comparisons);
    expect(JSON.stringify(comparisonBrief(comparisons))).not.toMatch(/rowNumbers|\.csv/);
  });

  it("does not use the last available value as a missing calendar month or divide by zero", () => {
    const rows = [{ month: "2025-01", sales: 0 }, { month: "2025-11", sales: 40 }, { month: "2026-01", sales: 120 }];
    const result = compareSources([source(rows)], "forecast sales")[0].sources[0].timeline;
    expect(result).toMatchObject({ mom: { value: null, percent: null }, yoy: { value: 0, percent: null }, forecast: { value: null }, swings: [] });
  });

  it("resolves relative questions from the saved focus and rejects conflicting years", () => {
    const previous = { id: "p", prompt: "sales", answer: "", month: "2026-01", metric: "sales" };
    const result = compareSources([source(history)], "上个月呢", previous);
    expect(result[0].sources[0].timeline).toMatchObject({ focus: "2025-12", current: 100 });
    expect(() => compareSources([source(history.slice(0, 1)), source(history.slice(3), "b")], "1月同比")).toThrow(/YYYY-MM/);
  });

  it("flags relative shifts and extreme rows without inferring a cause", () => {
    const rows = [10, 10, 10, 10, 200].map((sales, i) => ({ month: "2026-0" + (i + 1), sales }));
    const item = compareSources([source(rows)], "sales trends")[0].sources[0];
    expect(item.outliers[0]).toMatchObject({ row: 5, value: 200 });
    expect(item.timeline?.swings).toEqual([{ month: "2026-05", percent: 1900 }]);
  });

  it("preserves all source references, including zero and formatted currency", () => {
    const rows = Array.from({ length: 251 }, (_, i) => ({ month: "2026-01", sales: i === 0 ? "1,200" : i === 1 ? null : 0 }));
    const period = recheckPeriods(rows, analyzePeriods(rows, "month", ["2026-01"], "sales"));
    expect(period.periods[0].total).toBe(1200);
    const figure = recheckFigure(rows, { fields: ["sales"], kind: "aggregate", values: [1200, 4.8, 0, 1200], count: 250, rowNumbers: [] });
    const saved = normalizeAnalysisResult({ verifiedFigures: [figure], period });
    expect(saved.verifiedFigures?.[0].rowNumbers).toEqual(saved.period?.periods[0].rowNumbers);
    expect(saved.verifiedFigures?.[0].rowNumbers).toHaveLength(250);
    expect(saved.period?.periods[0].rowNumbers.at(-1)).toBe(251);
    expect(boundedToolOutput(period)).not.toContain("rowNumbers");
    expect(boundedToolOutput("a".repeat(50000)).length).toBeLessThan(2400);
  });

  it("rebuilds ratio contributors from a typed group and checks tampered totals", () => {
    const rows = Array.from({ length: 400 }, (_, i) => ({ group: i % 2 ? "1" : 1, a: 2, b: i === 0 ? 0 : 4 }));
    const checked = recheckFigure(rows, { fields: ["a", "b"], kind: "ratio", values: [50, 398, 796], count: 199, rowNumbers: [3] }, "group");
    expect(checked.rowNumbers).toHaveLength(199);
    expect(checked.rowNumbers.at(-1)).toBe(399);
    expect(() => recheckFigure(rows, { ...checked, values: [30, 398, 796] }, "group")).toThrow(/mismatch/);
    const period = analyzePeriods(history, "month", ["2026-01"], "sales");
    period.periods[0].total = 7;
    expect(() => recheckPeriods(history, period)).toThrow(/mismatch/);
  });

  it("rejects incompatible or sensitive-only columns and ignores corrupt result structures", () => {
    expect(() => compareSources([source(history), source([{ phone: 9, value: 2 }])], "sales")).toThrow(/shared numeric/);
    expect(() => compareSources([source([{ phone: 42 }])], "phone")).toThrow(/shared numeric/);
    expect(normalizeAnalysisResult({ comparisons: [{ metric: "invented" }] }).comparisons).toEqual([]);
  });
});
