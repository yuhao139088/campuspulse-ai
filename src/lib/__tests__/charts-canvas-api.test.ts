import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/canvas/series/route";
import { PUT } from "@/app/api/canvas/route";

const db = vi.hoisted(() => ({
  dataset: { findFirst: vi.fn() }, evidence: { findFirst: vi.fn() }, canvas: { upsert: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/access", () => ({
  workspaceAccess: async () => ({ user: { id: "owner" }, space: { id: "current" } }),
  audit: vi.fn(),
  ApiError: class extends Error { constructor(public status: number, message: string) { super(message); } },
  apiFailure: (error: { status?: number; name: string }) => Response.json({}, { status: error.status ?? (error.name === "ZodError" ? 400 : 500) }),
}));

const chart = { type: "bar", category: "class", metric: "fee", aggregation: "sum" };
const endpoint = "http://localhost/api/canvas/series";
function request(body: unknown) {
  return new Request(endpoint, { method: "POST", body: JSON.stringify(body) });
}
function sample(rows: object[]) {
  db.evidence.findFirst.mockResolvedValue({ content: {
    version: 4, columns: ["class", "fee", "date", "qty"], profile: { numericColumns: ["fee", "qty"] }, rows,
  } });
}

beforeEach(() => {
  vi.clearAllMocks();
  db.dataset.findFirst.mockResolvedValue({ id: "ds" });
  sample([
    { class: null, fee: 5, qty: 3, date: "2026-09-15" },
    { class: "—", fee: "1,280", qty: 1, date: "2026-09-30" },
    { class: "—", fee: null, qty: 0, date: "2026-09-18" },
    { class: "—", fee: 45, qty: 2, date: "2026-11" },
  ]);
});

describe("canvas series API", () => {
  it("preserves the legacy GET and returns a genuine gap", async () => {
    const response = await GET(new Request(endpoint + "?" + new URLSearchParams({ ...chart, dataset: "ds", type: "line", category: "date", month: "1" })));
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(await response.json()).toMatchObject({ datasetId: "ds", values: [1285, null, 45], groups: 3, rowCount: 4 });
  });

  it("applies all filters on source rows once and returns original row numbers", async () => {
    const response = await POST(request({ dataset: "ds", charts: [chart, { ...chart, type: "combo", secondary: "qty", aggregation: "average" }],
      filters: [{ kind: "month", column: "date", value: "2026-09" }, { kind: "category", column: "class", value: "—" }] }));
    expect(await response.json()).toMatchObject({
      version: 4, rowNumbers: [2, 3], rowCount: 2,
      series: [{ labels: ["—"], values: [1280], counts: [1] }, { values: [1280], secondValues: [0.5], secondCounts: [2] }],
    });
    expect(db.evidence.findFirst).toHaveBeenCalledTimes(1);
    expect(db.dataset.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "ds", spaceId: "current", status: "READY" } }));
  });

  it("checks dataset access before reading evidence and rejects invalid fields", async () => {
    db.dataset.findFirst.mockResolvedValueOnce(null);
    expect((await POST(request({ dataset: "ds", charts: [chart] }))).status).toBe(404);
    expect(db.evidence.findFirst).not.toHaveBeenCalled();
    for (const option of [{ type: "heatmap" }, { type: "combo", secondary: "class" }, { type: "scatter", aggregation: "raw" }, { metric: "unknown" }]) {
      expect((await POST(request({ dataset: "ds", charts: [{ ...chart, ...option }] }))).status).toBe(400);
    }
    expect((await POST(request({ dataset: "ds", charts: [chart], filters: [{ column: "unknown", kind: "category", value: null }] }))).status).toBe(400);
  });

  it("filters before clipping groups, does not truncate totals or present a partial pie as complete", async () => {
    sample(Array.from({ length: 220 }, (_, index) => ({ class: String(index), fee: 1 })));
    const response = await POST(request({ dataset: "ds", charts: [chart] }));
    const { series: [data] } = await response.json();
    expect(data.groups).toBe(220);
    expect(data.labels).toHaveLength(200);
    const filtered = await POST(request({ dataset: "ds", charts: [chart], filters: [{ column: "class", kind: "category", value: "219" }] }));
    expect(await filtered.json()).toMatchObject({ rowNumbers: [220], series: [{ groups: 1, values: [1] }] });
    const pie = await GET(new Request(endpoint + "?" + new URLSearchParams({ dataset: "ds", ...chart, type: "pie" })));
    expect(pie.status).toBe(422);
  });

  it("stores only chart configuration, including order and palette", async () => {
    const config = {
      datasetId: "ds", dashboard: true, chartType: "c", components: ["c", "b"],
      charts: [{ ...chart, type: "combo", secondary: "qty", palette: "sunset", id: "c", title: "Combo" }, { ...chart, id: "b", title: "Old" }],
    };
    const response = await PUT(request({ ...config, filters: [{ column: "class", value: "Example" }] }));
    expect(response.ok).toBe(true);
    expect(db.canvas.upsert.mock.calls[0][0].update.config).toEqual(config);
    expect(db.canvas.upsert.mock.calls[0][0].where.userId_spaceId).toEqual({ userId: "owner", spaceId: "current" });
  });
});
