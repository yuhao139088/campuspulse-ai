import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findAnalysis: vi.fn(), saveAnalysis: vi.fn(), saveReport: vi.fn(), saveVersion: vi.fn(), callAI: vi.fn(), runAgent: vi.fn(), saveTask: vi.fn(), references: vi.fn(), findDataset: vi.fn(), updateDataset: vi.fn(), updateEvidence: vi.fn() }));
vi.mock("@/lib/prisma", () => {
  const transaction = { report: { create: mocks.saveReport }, reportVersion: { create: mocks.saveVersion }, dataset: { findFirst: mocks.findDataset, updateMany: mocks.updateDataset }, evidence: { update: mocks.updateEvidence } };
  return { prisma: {
    analysis: { findFirst: mocks.findAnalysis, create: mocks.saveAnalysis }, actionTask: { create: mocks.saveTask }, workspaceReference: { findMany: mocks.references }, dataset: { findFirst: mocks.findDataset, findMany: async () => [{ id: 'dataset-a', updatedAt: new Date(0) }] },
    $transaction: async (action: (client: typeof transaction) => unknown) => action(transaction),
  } };
});
vi.mock("@/lib/access", async () => {
  const { ApiError } = await import("@/lib/errors");
  return {
    ApiError, workspaceAccess: async () => ({ space: { id: "space-a" }, user: { id: "user-a", demo: false } }), audit: async () => undefined,
    apiFailure: (error: unknown) => Response.json({ error: error instanceof Error ? error.message : "failure" }, { status: error instanceof ApiError ? error.status : 503 }),
  };
});
vi.mock("@/lib/ai/agent", () => ({ runAgent: mocks.runAgent }));
vi.mock("@/lib/ai/provider", () => ({ callAI: mocks.callAI }));
vi.mock("@/lib/security/moderation", () => ({ reviewContent: vi.fn(), approvedModerationReplay: async () => null }));
vi.mock("@/lib/system-config", () => ({ uploadConfig: async () => ({ maxRows: 20000 }) }));

import { POST as buildReport } from "./reports/route";
import { POST as createTask } from "./tasks/route";
import { workspaceKnowledge } from "@/lib/ai/workspace-knowledge";
import { PATCH as reviewImage } from "./datasets/[id]/route";
import { POST as analyze } from "./ai/analyze/route";
import type { AnalysisStage } from "@/lib/ai/analysis-progress";

vi.mock("@/lib/storage", () => ({ removeObject: vi.fn() }));

function post(data: Record<string, unknown>) {
  return new Request("http://localhost", { method: "POST", body: JSON.stringify(data) });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findAnalysis.mockResolvedValue({ id: "analysis-a", dataset: { id: "dataset-a", name: "October.csv" }, prompt: "October attendance", answer: "621", result: { answer: "621" } });
  mocks.saveReport.mockImplementation(async ({ data }) => ({ id: "report-a", ...data }));
  mocks.saveVersion.mockImplementation(async ({ data }) => ({ id: "version-a", ...data }));
});

describe("saved analysis workflow", () => {
  it("creates a report and initial version from the authorized analysis without another model call", async () => {
    const response = await buildReport(post({ title: "October review", datasetId: "dataset-a", analysisId: "analysis-a", locale: "en" }));
    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload.report.content).toMatchObject({ analysisId: "analysis-a", markdown: expect.stringContaining("621") });
    expect(payload.version).toMatchObject({ reportId: "report-a", number: 1, content: payload.report.content });
    expect(mocks.findAnalysis).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "analysis-a", dataset: { spaceId: "space-a" } } }));
    expect(mocks.runAgent).not.toHaveBeenCalled();
    expect(mocks.callAI).not.toHaveBeenCalled();
  });

  it("rejects inconsistent datasets and inaccessible analysis IDs", async () => {
    expect((await buildReport(post({ title: "Review", datasetId: "dataset-b", analysisId: "analysis-a" }))).status).toBe(409);
    mocks.findAnalysis.mockResolvedValueOnce(null);
    expect((await buildReport(post({ title: "Review", analysisId: "private-source" }))).status).toBe(404);
    expect(mocks.saveReport).not.toHaveBeenCalled();
  });

  it("builds a direct report with calculated numbers and source rows without rewriting them", async () => {
    mocks.findDataset.mockResolvedValue({ id: "dataset-a" });
    mocks.runAgent.mockResolvedValue({ datasetId: "dataset-a", source: { name: "October.csv" }, answer: "Check the attendance totals below.", guarded: true, partial: true,
      verifiedFigures: [{ kind: "aggregate", fields: ["attendance"], values: [621, 310.5, 300, 321], rowNumbers: [1, 3], count: 2 }],
    });
    const response = await buildReport(post({ title: "October review", datasetId: "dataset-a", prompt: "October attendance", locale: "en" }));
    expect(response.status).toBe(201);
    const { markdown, report } = await response.json();
    expect(markdown).toContain("Total 621");
    expect(markdown).toContain("/datasets/dataset-a?row=3#data-preview");
    expect(markdown).toContain("The model did not finish.");
    expect(markdown).not.toContain("/analysis?analysis=");
    expect(report.content.markdown).toBe(markdown);
    expect(mocks.runAgent).toHaveBeenCalledOnce();
    expect(mocks.callAI).not.toHaveBeenCalled();
  });

  it("links follow-up tasks to the authorized analysis", async () => {
    mocks.saveTask.mockResolvedValue({ id: "task-a" });
    expect((await createTask(post({ title: "Collect missing records", analysisId: "analysis-a" }))).status).toBe(201);
    expect(mocks.saveTask).toHaveBeenCalledWith({ data: { title: "Collect missing records", analysisId: "analysis-a", userId: "user-a", spaceId: "space-a" } });
  });

  it("emits actual progress events before delivering a persisted analysis", async () => {
    const stats = { answer: "621", mode: "computed", datasetId: "dataset-a", tools: ["analyze_periods"], evidence: ["October.csv"] };
    mocks.runAgent.mockImplementation(async (_space, _prompt, _locale, _dataset, _purpose, stage: (value: AnalysisStage) => void) => {
      stage("loading");
      stage("statistics");
      return stats;
    });
    mocks.saveAnalysis.mockResolvedValue({ id: "analysis-a" });
    const response = await analyze(new Request("http://localhost/api/ai/analyze", {
      method: "POST", headers: { Accept: "application/x-ndjson" }, body: JSON.stringify({ prompt: "October total", datasetId: "dataset-a" }),
    }));
    expect(response.headers.get("content-type")).toContain("application/x-ndjson");
    expect((await response.text()).trim().split("\n").map((line) => JSON.parse(line))).toEqual([
      { stage: "reviewing_input" }, { stage: "loading" }, { stage: "statistics" }, { stage: "reviewing_output" }, { stage: "saving" }, { result: { ...stats, id: "analysis-a" } },
    ]);
    expect(mocks.saveAnalysis).toHaveBeenCalledOnce();
  });

  it("cancels upstream work and prevents persistence when the analysis stream is closed", async () => {
    let notified!: () => void;
    const aborted = new Promise<void>((resolve) => { notified = resolve; });
    mocks.runAgent.mockImplementation(async (_space, _prompt, _locale, _dataset, _purpose, stage: (value: AnalysisStage) => void, signal: AbortSignal) => {
      stage("model");
      await new Promise((_, reject) => signal.addEventListener("abort", () => { notified(); reject(signal.reason); }, { once: true }));
    });
    const response = await analyze(new Request("http://localhost/api/ai/analyze", {
      method: "POST", headers: { Accept: "application/x-ndjson" }, body: JSON.stringify({ prompt: "Wait for model", datasetId: "dataset-a" }),
    }));
    const reader = response.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("reviewing_input");
    const { value } = await reader.read();
    expect(new TextDecoder().decode(value)).toContain("model");
    await reader.cancel();
    await aborted;
    expect(mocks.saveAnalysis).not.toHaveBeenCalled();
  });

  it("ranks matching workspace references, retaining their versions and filtering by space", async () => {
    mocks.references.mockResolvedValue([{ id: "good", title: "签到规定", content: "核对现场签到记录。", version: 3 }, { id: "other", title: "设备采购", content: "采购预算。", version: 1 }]);
    const results = await workspaceKnowledge("space-a", "签到规定", "zh");
    expect(results[0]).toMatchObject({ id: "good", version: 3, source: "workspace" });
    expect(results.map((item) => item.id)).not.toContain("other");
    expect(mocks.references).toHaveBeenCalledWith(expect.objectContaining({ where: { spaceId: "space-a" } }));
    expect((await workspaceKnowledge("space-a", "attendance policy", "en"))[0]).toMatchObject({ id: "good", version: 3 });
    expect(await workspaceKnowledge("space-a", "planetary telescope", "en")).toEqual([]);
  });

  it("continues scanning older workspace references past the first hundred", async () => {
    mocks.references.mockResolvedValueOnce(Array.from({ length: 100 }, (_, index) => ({ id: `item-${index}`, title: "设备采购", content: "设备清单", version: 1 })))
      .mockResolvedValueOnce([{ id: "older-reference", title: "签到规则", content: "核对签到。", version: 4 }]);
    expect((await workspaceKnowledge("space-a", "签到规则", "zh"))[0]).toMatchObject({ id: "older-reference", version: 4 });
    expect(mocks.references).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: { spaceId: "space-a", id: { gt: "item-99" } } }));
  });

  it("retains original OCR evidence and recalculates profiles from reviewed values", async () => {
    const ocr = { text: "摄影社 27", fields: { table: [{ club: "摄影社", attendance: "21" }] } };
    mocks.findDataset.mockResolvedValue({ id: "photo-a", status: "PROCESSING", evidence: [{ id: "ocr-a", content: { rows: [{ club: "摄影社", attendance: "21" }], columns: ["club", "attendance"], ocr } }] });
    mocks.updateDataset.mockResolvedValue({ count: 1 });
    const response = await reviewImage(post({ edits: [{ row: 0, field: "attendance", value: "27" }] }), { params: Promise.resolve({ id: "photo-a" }) });
    expect(response.status).toBe(200);
    expect(mocks.updateDataset).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "photo-a", spaceId: "space-a", status: "PROCESSING" } }));
    expect(mocks.updateEvidence).toHaveBeenCalledWith({ where: { id: "ocr-a" }, data: { content: expect.objectContaining({
      rows: [{ club: "摄影社", attendance: "27" }], ocr, profile: expect.objectContaining({ numericColumns: ["attendance"] }), review: expect.objectContaining({ edits: [{ row: 0, field: "attendance", value: "27", before: "21" }] }),
    }) } });
  });

  it("records OCR removals and additions while preserving the scan and final row count", async () => {
    const originals = [{ attendance: "wrong" }, { attendance: "7" }];
    mocks.findDataset.mockResolvedValue({ id: "photo-a", status: "PROCESSING", evidence: [{ id: "ocr-a", content: { rows: originals, columns: ["attendance"], ocr: { text: "scan" } } }] });
    mocks.updateDataset.mockResolvedValue({ count: 1 });
    const response = await reviewImage(post({ edits: [], removed: [0], added: [{ attendance: "11" }, { attendance: "84" }] }), { params: Promise.resolve({ id: "photo-a" }) });
    expect(response.status).toBe(200);
    expect(mocks.updateDataset).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ rowCount: 3 }) }));
    expect(mocks.updateEvidence).toHaveBeenCalledWith({ where: { id: "ocr-a" }, data: { content: expect.objectContaining({
      rows: [{ attendance: "7" }, { attendance: "11" }, { attendance: "84" }], ocr: { text: "scan" },
      review: expect.objectContaining({ removed: [{ index: 0, before: originals[0] }], added: [{ attendance: "11" }, { attendance: "84" }] }),
    }) } });
  });
});
