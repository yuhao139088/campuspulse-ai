import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { chartData } from "../../charts";
import { evidenceReport } from "../evidence-report";
import type { DataRow } from "../tools";

const mocks = vi.hoisted(() => ({ callAI: vi.fn(), findFirst: vi.fn() }));
vi.mock("../../prisma", () => ({ prisma: { dataset: { findFirst: mocks.findFirst }, workspaceReference: { findMany: async () => [] } } }));
vi.mock("../../access", () => ({ ApiError: class extends Error { constructor(public status: number, message: string) { super(message); } } }));
vi.mock("../../system-config", () => ({ aiConfig: async () => ({ model: "test-model", timeout: 60 }) }));
vi.mock("../provider", () => ({ callAI: mocks.callAI }));
import { runAgent } from "../agent";

const recommendation = { title: "Ratings by activity", reason: "Compare average satisfaction", category: "activity", metric: "rating", aggregation: "average", type: "bar" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findFirst.mockResolvedValue({ id: "selected-dataset", name: "Ratings", evidence: [{ kind: "TABLE", content: { rows: [{ month: "2026-10", activity: "Workshop", registered: 20, checkedIn: 15, rating: 4 }, { month: "2026-11", activity: "Welcome", registered: 40, checkedIn: 20, rating: 5 }] } }] });
});

describe("chart recommendation Agent", () => {
  it("reuses one set of source rows across monthly analysis, chart and report", async () => {
    const rows = Papa.parse<DataRow>(readFileSync("data/demo/club-operations.csv", "utf8"), { header: true, skipEmptyLines: true }).data;
    mocks.findFirst.mockResolvedValueOnce({ id: "selected-dataset", name: "club-operations.csv", evidence: [{ kind: "TABLE", content: { rows } }] });
    const result = await runAgent("space", "10 月签到总数是多少？", "zh", "selected-dataset");
    expect(result.mode).toBe("computed");
    expect(result.period?.periods).toEqual([{ month: "2026-10", rowCount: 3, rowNumbers: [6, 7, 8], numericCount: 3, total: 621, rowEvidenceVerified: true }]);
    expect(mocks.callAI).not.toHaveBeenCalled();
    const chart = chartData(rows, { title: "Monthly attendance", type: "line", category: "month", metric: "attendance", aggregation: "sum", groupByMonth: true });
    expect(chart.values[chart.labels.indexOf("2026-10")]).toBe(621);
    const report = evidenceReport("签到复盘", "zh", { id: "analysis-1", prompt: "10 月签到总数", answer: result.answer, result, dataset: { id: "selected-dataset", name: "club-operations.csv" } });
    expect(report).toContain("| 2026-10 | attendance | 621 |");
    expect(report).toContain("/datasets/selected-dataset?version=1&row=8#data-preview");
    expect(report).toContain("/analysis?analysis=analysis-1");
  });

  it("only links rows that actually contribute to a monthly total, including a valid zero", async () => {
    const rows = [12, null, 0, 13].map((attendance) => ({ month: "2026-10", attendance }));
    mocks.findFirst.mockResolvedValueOnce({ id: "selected-dataset", name: "Attendance", evidence: [{ kind: "TABLE", content: { rows } }] });
    const result = await runAgent("space", "10 月签到总数是多少？", "zh", "selected-dataset");
    expect(result.period?.periods[0]).toMatchObject({ total: 25, rowCount: 4, numericCount: 3, rowNumbers: [1, 3, 4] });
  });

  it("rejects a model's invented figures and renders calculated totals with contributing rows", async () => {
    const rows = [{ attendance: 12, phone: "private fixture" }, { attendance: 13, phone: "private fixture" }];
    mocks.findFirst.mockResolvedValueOnce({ id: "selected-dataset", name: "Attendance", evidence: [{ kind: "TABLE", content: { rows } }] });
    mocks.callAI.mockResolvedValueOnce({ content: "", tool_calls: [{ id: "calc", function: { name: "aggregate_metrics", arguments: '{"column":"attendance"}' } }] })
      .mockResolvedValueOnce({ content: JSON.stringify({ answer: "签到合计 **99**\n核对原始记录。", actionPlan: ["添加九十九人"], traces: [{ name: "detect_anomalies", arguments: { column: "attendance" }, result: [{ rowIndex: 0, value: 99, zScore: 50 }] }] }) });
    const result = await runAgent("space", "核对整体签到", "zh", "selected-dataset");
    expect(result.answer).toBe("核对原始记录。");
    expect(result.actionPlan).toEqual([]);
    expect(result.verifiedAnomalies).toEqual([]);
    expect(result.verifiedFigures).toMatchObject([{ fields: ["attendance"], values: [25, 12.5, 12, 13], rowNumbers: [1, 2] }]);
    expect(JSON.stringify(mocks.callAI.mock.calls[0][0])).not.toMatch(/private fixture|"phone"/);
    const report = evidenceReport("签到复盘", "zh", { id: "analysis-1", prompt: "核对整体签到", answer: result.answer, result, dataset: { id: "selected-dataset", name: "Attendance" } });
    expect(report).toContain("合计 25");
    expect(report).not.toContain("99");
  });

  it("retains calculated figures when the upstream model disconnects after a tool run", async () => {
    mocks.callAI.mockResolvedValueOnce({ content: "", tool_calls: [{ id: "calc", function: { name: "aggregate_metrics", arguments: '{"column":"checkedIn"}' } }] })
      .mockRejectedValueOnce(new Error("model unavailable"));
    const result = await runAgent("space", "Review all check-ins", "en", "selected-dataset");
    expect(result).toMatchObject({ mode: "computed", partial: true, verifiedFigures: [{ values: [35, 17.5, 15, 20], rowNumbers: [1, 2] }] });
  });

  it("blocks a conclusion for a month without data and suggests a verification task", async () => {
    mocks.findFirst.mockResolvedValueOnce({ id: "selected-dataset", name: "Attendance", evidence: [{ kind: "TABLE", content: { rows: [{ month: "2026-10", attendance: 27 }] } }] });
    const result = await runAgent("space", "为什么 11 月签到下降？", "zh", "selected-dataset");
    expect(result.period).toMatchObject({ lastMonth: "2026-10", missingMonths: ["2026-11"], periods: [] });
    expect(result.answer).toContain("无法据此判断");
    expect(result.actionPlan[0]).toContain("补齐 2026-11");
    expect(mocks.callAI).not.toHaveBeenCalled();
  });

  it("keeps ambiguous or filtered monthly questions on the full analysis path", async () => {
    mocks.callAI.mockResolvedValueOnce({ content: JSON.stringify({ answer: "A narrower result requires context." }) });
    const result = await runAgent("space", "10 月只算 Workshop 的签到总人数", "zh", "selected-dataset");
    expect(result.mode).toBe("live");
    expect(mocks.callAI).toHaveBeenCalledTimes(1);
  });
  it("returns explicit arithmetic ratios without asserting business meaning", async () => {
    mocks.callAI.mockResolvedValueOnce({ content: "", tool_calls: [{ id: "tool-ratio", function: { name: "calculate_ratio", arguments: JSON.stringify({ numeratorColumn: "checkedIn", denominatorColumn: "registered", groupBy: "activity" }) } }] })
      .mockResolvedValueOnce({ content: JSON.stringify({ answer: "The grouped ratio was calculated from the selected fields." }) });
    const result = await runAgent("space", "Calculate a ratio by activity", "en", "selected-dataset");
    const ratioTrace = result.traces.find((trace) => trace.name === "calculate_ratio");
    expect(ratioTrace?.result).toMatchObject({ numeratorColumn: "checkedIn", denominatorColumn: "registered", groupBy: "activity", interpretation: expect.stringContaining("does not infer or validate") });
    expect((ratioTrace?.result as { results: { group: string; ratioPercent: number }[] }).results).toEqual([
      { group: "Workshop", numerator: 15, denominator: 20, ratioPercent: 75, validRows: 1, excludedRows: 0 },
      { group: "Welcome", numerator: 20, denominator: 40, ratioPercent: 50, validRows: 1, excludedRows: 0 },
    ]);
    const report = evidenceReport("Ratio review", "en", { id: "analysis-2", prompt: "Calculate a ratio by activity", answer: result.answer, result, dataset: { id: "selected-dataset", name: "Ratings" } });
    expect(report).toContain("Ratios use totals before rounding.");
    expect(report).toContain("Ratio 75%, numerator 15, denominator 20");
  });

  it("rejects ratio calculations that reference columns outside the dataset", async () => {
    mocks.callAI.mockResolvedValueOnce({ content: "", tool_calls: [{ id: "tool-ratio", function: { name: "calculate_ratio", arguments: JSON.stringify({ numeratorColumn: "registered", denominatorColumn: "invented" }) } }] })
      .mockResolvedValueOnce({ content: JSON.stringify({ answer: "The selected field was unavailable." }) });
    const result = await runAgent("space", "Calculate a ratio", "en", "selected-dataset");
    expect(result.traces.find((trace) => trace.name === "calculate_ratio")?.result).toMatchObject({ error: "Choose actual numeric fields" });
  });

  it("rejects ratios that reuse a field as both numerator and denominator", async () => {
    mocks.callAI.mockResolvedValueOnce({ content: "", tool_calls: [{ id: "tool-ratio", function: { name: "calculate_ratio", arguments: JSON.stringify({ numeratorColumn: "registered", denominatorColumn: "registered" }) } }] })
      .mockResolvedValueOnce({ content: JSON.stringify({ answer: "The ratio fields must be distinct." }) });
    const result = await runAgent("space", "Calculate a ratio", "en", "selected-dataset");
    expect(result.traces.find((trace) => trace.name === "calculate_ratio")?.result).toMatchObject({ error: "Numerator and denominator must be different fields" });
  });

  it("does not silently choose the first numeric field when a metric is omitted", async () => {
    mocks.callAI.mockResolvedValueOnce({ content: "", tool_calls: [{ id: "tool-aggregate", function: { name: "aggregate_metrics", arguments: "{}" } }] })
      .mockResolvedValueOnce({ content: JSON.stringify({ answer: "Select a metric before aggregating." }) });
    const result = await runAgent("space", "Aggregate the metric", "en", "selected-dataset");
    expect(result.traces.find((trace) => trace.name === "aggregate_metrics")?.result).toMatchObject({ error: "Choose an actual numeric column explicitly; no default metric is selected" });
  });

  it("executes the action-plan tool from deterministic anomaly results", async () => {
    const rows = [{ rating: 3 }, { rating: 3.1 }, { rating: 3 }, { rating: 3.2 }, { rating: 5 }];
    mocks.findFirst.mockResolvedValueOnce({ id: "selected-dataset", name: "Ratings", evidence: [{ kind: "TABLE", content: { rows } }] });
    mocks.callAI.mockResolvedValueOnce({ content: "", tool_calls: [{ id: "tool-plan", function: { name: "create_action_plan", arguments: JSON.stringify({ column: "rating" }) } }] })
      .mockResolvedValueOnce({ content: JSON.stringify({ answer: "Review the candidate records." }) });
    const result = await runAgent("space", "Make a cautious review plan", "en", "selected-dataset");
    const planTrace = result.traces.find((trace) => trace.name === "create_action_plan");
    expect(planTrace?.result).toMatchObject({ metricColumn: "rating", rowCount: 5, limitation: expect.stringContaining("do not establish an error or its cause") });
    expect((planTrace?.result as { actions: string[] }).actions[0]).toContain("rating");
  });

  it("honors tool fields and aggregation and validates final configurations against scoped data", async () => {
    mocks.callAI.mockResolvedValueOnce({ content: "", tool_calls: [{ id: "tool-1", function: { name: "generate_chart_config", arguments: JSON.stringify(recommendation) } }] })
      .mockResolvedValueOnce({ content: JSON.stringify({ answer: "## Recommendation\n- Compare ratings.", chartRecommendations: [recommendation, { ...recommendation, category: "invented" }] }) });
    const result = await runAgent("authorized-space", "Suggest charts", "en", "selected-dataset", "chart_recommendations");
    expect(mocks.findFirst.mock.calls[0][0].where).toEqual({ spaceId: "authorized-space", id: "selected-dataset" });
    expect(result.chartRecommendations).toEqual([recommendation]);
    expect(result.traces.find((trace) => trace.name === "generate_chart_config")?.result).toEqual({ ...recommendation, datasetId: "selected-dataset" });
    expect(mocks.callAI.mock.calls[1][0].find((message: { role: string }) => message.role === "tool").content).toContain('"aggregation":"average"');
  });
  it("recovers a validated configuration from actual tool results if final JSON omits it", async () => {
    mocks.callAI.mockResolvedValueOnce({ content: "", tool_calls: [{ id: "tool-1", function: { name: "recommend_chart", arguments: JSON.stringify(recommendation) } }] })
      .mockResolvedValueOnce({ content: JSON.stringify({ answer: "## Recommended chart\n- Ratings." }) });
    expect((await runAgent("space", "Charts", "en", "selected-dataset", "chart_recommendations")).chartRecommendations).toEqual([recommendation]);
  });
  it("reports failure when the model only produces invalid configurations", async () => {
    mocks.callAI.mockResolvedValue({ content: JSON.stringify({ answer: "Chart", chartRecommendations: [{ ...recommendation, metric: "missing" }] }) });
    await expect(runAgent("space", "Charts", "en", "selected-dataset", "chart_recommendations")).rejects.toThrow("AI did not return valid chart recommendations");
  });
});
