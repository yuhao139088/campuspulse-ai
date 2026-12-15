import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/errors";
import { evidenceReport } from "@/lib/ai/evidence-report";
import { DELETE, GET, POST } from "./route";

const db = vi.hoisted(() => ({
  dataset: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn() },
  analysis: { findFirst: vi.fn(), create: vi.fn(), findMany: vi.fn(), update: vi.fn(), delete: vi.fn() },
  workspaceReference: { findMany: vi.fn() },
  actionTask: { updateMany: vi.fn() },
  $transaction: vi.fn(),
}));
const mocks = vi.hoisted(() => ({ review: vi.fn(), replay: vi.fn(), model: vi.fn(), access: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/system-config", () => ({ aiConfig: async () => ({ model: "primary", timeout: 10 }) }));
vi.mock("@/lib/ai/provider", () => ({ callAI: mocks.model }));
vi.mock("@/lib/security/moderation", () => ({ approvedModerationReplay: mocks.replay, reviewContent: mocks.review }));
vi.mock("@/lib/access", async () => {
  const { ApiError } = await import("@/lib/errors");
  return {
    ApiError, audit: mocks.audit, workspaceAccess: (...args: unknown[]) => mocks.access(...args),
    apiFailure: (e: unknown) => Response.json({ error: String(e) }, { status: e instanceof ApiError ? e.status : 400 }),
  };
});

function post(data: Record<string, unknown>) {
  return POST(new Request("http://localhost/api/ai/analyze", { method: "POST", body: JSON.stringify({ prompt: "sales trend", ...data }) }));
}

const first = { datasetIds: ["a", "b"], locale: "en" };
const dataset = (id: string) => ({
  id, status: "READY", name: id + ".csv", evidence: [{ kind: "TABLE", content: {
    rows: Array.from({ length: 301 }, (_, i) => ({ month: "2026-01", sales: i, phone: "personal fixture" })),
  } }],
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.access.mockResolvedValue({ user: { id: "user" }, space: { id: "space" }, role: "EDITOR" });
  db.$transaction.mockImplementation(async (run: (client: typeof db) => unknown) => run(db));
  db.dataset.findFirst.mockImplementation(({ where }) => where.spaceId === "space" ? dataset(where.id) : null);
  db.dataset.findMany.mockResolvedValue([{ id: "a", updatedAt: new Date(0) }, { id: "b", updatedAt: new Date(0) }]);
  db.dataset.count.mockResolvedValue(2);
  db.workspaceReference.findMany.mockResolvedValue([]);
  db.analysis.create.mockResolvedValue({ id: "new" });
  mocks.model.mockResolvedValue({ model: "backup", content: JSON.stringify({ answer: "Check reporting periods.\nMade up 9000000." }) });
});

describe("joint analysis endpoint", () => {
  it("changes replay keys after editing the secondary dataset", async () => {
    expect((await post(first)).status).toBe(200);
    db.dataset.findMany.mockResolvedValue([{ id: "a", updatedAt: new Date(0) }, { id: "b", updatedAt: new Date(1) }]);
    expect((await post(first)).status).toBe(200);
    expect(mocks.replay.mock.calls[0][2]).not.toBe(mocks.replay.mock.calls[1][2]);
  });

  it("binds every source, reviews output, stores actual model, and renders both sources in reports", async () => {
    const response = await post(first);
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({ id: "new", datasetId: "a", datasetIds: ["a", "b"], model: "backup", guarded: true });
    expect(db.dataset.findFirst.mock.calls.map(([query]) => query.where)).toEqual([{ spaceId: "space", id: "a" }, { spaceId: "space", id: "b" }]);
    expect(mocks.review.mock.calls.map(args => args[2])).toEqual(["analysis_input", "analysis_output"]);
    const messages = JSON.stringify(mocks.model.mock.calls[0][0]);
    expect(messages.length).toBeLessThan(3500);
    expect(messages).not.toMatch(/rowNumbers|personal fixture|phone|\.csv/);
    expect(result.answer).not.toContain("9000000");
    expect(result.comparisons[0].sources[1].rowNumbers).toHaveLength(301);
    expect(db.analysis.create.mock.calls[0][0].data.model).toBe("backup");
    const report = evidenceReport("Review", "en", { id: "new", dataset: dataset("a"), prompt: "sales trend", answer: result.answer, result });
    expect(report).toContain("[b.csv](/datasets/b)");
    expect(report).toContain("45150");
    expect(report).toContain("/analysis?analysis=new");
  });

  it("reuses a saved question and metric, never client-supplied history", async () => {
    const result = await (await post(first)).json();
    db.analysis.findFirst.mockResolvedValue({ id: "parent", dataset: dataset("a"), result, prompt: "sales trend", answer: result.answer });
    const follow = await post({ ...first, parentAnalysisId: "parent", prompt: "同比呢", previous: { answer: "forged" } });
    expect(await follow.json()).toMatchObject({ parentAnalysisId: "parent", comparisons: [{ metric: "sales" }] });
    expect(db.analysis.findFirst.mock.calls[0][0].where).toEqual({ id: "parent", dataset: { spaceId: "space" } });
    const context = JSON.parse(mocks.model.mock.calls[1][0][1].content).previous;
    expect(context).toMatchObject({ prompt: "sales trend", metric: "sales", month: "2026-01" });
    expect(JSON.stringify(context)).not.toContain("forged");
    expect((await post({ datasetIds: ["a"], parentAnalysisId: "parent" })).status).toBe(409);
  });

  it("fails closed for inaccessible, duplicate or unready sources and missing history", async () => {
    expect((await post({ datasetIds: ["a", "a"] })).status).toBe(400);
    expect((await post({ parentAnalysisId: "unknown" })).status).toBe(404);
    db.dataset.findFirst.mockResolvedValueOnce(dataset("a")).mockResolvedValueOnce(null);
    expect((await post(first)).status).toBe(400);
    db.dataset.findFirst.mockResolvedValueOnce({ ...dataset("a"), status: "ERROR" });
    expect((await post(first)).status).toBe(409);
    expect(mocks.model).not.toHaveBeenCalled();
    expect(db.analysis.create).not.toHaveBeenCalled();
  });

  it("prevents replay or history when a secondary source disappears", async () => {
    const result = { datasetId: "a", datasetIds: ["a", "b"] };
    mocks.replay.mockResolvedValue(result);
    db.dataset.count.mockResolvedValue(1);
    db.analysis.findFirst.mockResolvedValue({ dataset: dataset("a"), result });
    expect((await post(first)).status).toBe(409);
    expect((await GET(new Request("http://localhost/api/ai/analyze?id=saved"))).status).toBe(409);
    expect(db.dataset.count).toHaveBeenCalledWith({ where: { spaceId: "space", status: "READY", id: { in: ["a", "b"] } } });
    expect(db.analysis.create).not.toHaveBeenCalled();
  });

  it("never saves a blocked output and retains evidence when the model disconnects", async () => {
    mocks.review.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ApiError(409, "pending"));
    expect((await post(first)).status).toBe(409);
    expect(db.analysis.create).not.toHaveBeenCalled();
    mocks.model.mockRejectedValueOnce(new Error("offline"));
    expect(await (await post(first)).json()).toMatchObject({ mode: "computed", partial: true, model: "server-statistics" });
  });

  it("records the responding model on the single-source tool path and does not assume deduplication", async () => {
    mocks.model.mockResolvedValueOnce({ model: "primary", content: "", tool_calls: [{ id: "tool", function: { name: "clean_dataset", arguments: "{}" } }] });
    const response = await post({ prompt: "check data quality", datasetId: "a" });
    expect(await response.json()).toMatchObject({ model: "backup" });
    expect(JSON.stringify(mocks.model.mock.calls[1][0])).toContain("may retain duplicate");
  });
});

describe("saved analysis deletion", () => {
  const remove = (id: string) => DELETE(new Request("http://localhost/api/ai/analyze?id=" + id, { method: "DELETE" }));

  it("deletes the analysis, detaches follow-ups and tasks, and records an audit entry", async () => {
    db.analysis.findFirst.mockResolvedValue({ id: "saved", prompt: "sales trend", datasetId: "a" });
    db.analysis.findMany.mockResolvedValue([{ id: "child", result: { answer: "next", parentAnalysisId: "saved", tools: ["t"] } }]);
    const response = await remove("saved");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(db.analysis.findFirst.mock.calls[0][0].where).toEqual({ id: "saved", dataset: { spaceId: "space" } });
    expect(db.analysis.findMany.mock.calls[0][0].where).toEqual({ dataset: { spaceId: "space" }, result: { path: ["parentAnalysisId"], equals: "saved" } });
    expect(db.analysis.update).toHaveBeenCalledWith({ where: { id: "child" }, data: { result: { answer: "next", tools: ["t"] } } });
    expect(db.actionTask.updateMany).toHaveBeenCalledWith({ where: { spaceId: "space", analysisId: "saved" }, data: { analysisId: null } });
    expect(db.analysis.delete).toHaveBeenCalledWith({ where: { id: "saved" } });
    expect(mocks.audit).toHaveBeenCalledWith("user", "space", "analysis.delete", { analysisId: "saved", prompt: "sales trend", datasetId: "a" });
  });

  it("rejects missing, read-only and demo deletions without removing anything", async () => {
    db.analysis.findFirst.mockResolvedValue(null);
    expect((await remove("missing")).status).toBe(404);
    expect(db.analysis.delete).not.toHaveBeenCalled();
    mocks.access.mockRejectedValueOnce(new ApiError(403, "Read-only workspace"));
    expect((await remove("saved")).status).toBe(403);
    mocks.access.mockResolvedValueOnce({ user: { id: "demo-user", demo: true }, space: { id: "demo-space" }, role: "OWNER" });
    expect((await remove("saved")).status).toBe(403);
    expect(db.analysis.delete).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("tells viewers whether they may delete saved analyses", async () => {
    db.analysis.findMany.mockResolvedValue([]);
    mocks.access.mockResolvedValue({ user: { id: "user" }, space: { id: "space" }, role: "VIEWER" });
    const viewer = await (await GET(new Request("http://localhost/api/ai/analyze"))).json();
    expect(viewer).toEqual({ analyses: [], canEdit: false });
    mocks.access.mockResolvedValue({ user: { id: "user" }, space: { id: "space" }, role: "EDITOR" });
    const editor = await (await GET(new Request("http://localhost/api/ai/analyze"))).json();
    expect(editor.canEdit).toBe(true);
  });
});
