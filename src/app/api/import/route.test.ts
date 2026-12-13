import { beforeEach, expect, it, vi } from "vitest";
import { POST as preview } from "../data/preview/route";
import { POST as upload } from "./route";
import { readFile } from "node:fs/promises";

const mocks = vi.hoisted(() => ({ create: vi.fn(), store: vi.fn(), remove: vi.fn(), model: vi.fn(), guard: vi.fn() }));
vi.mock("@/lib/access", async () => ({
  ApiError: (await import("@/lib/errors")).ApiError,
  workspaceAccess: async () => ({ user: { id: "user" }, space: { id: "space" } }),
  audit: vi.fn(),
  apiFailure: (error: { status?: number }) => Response.json({}, { status: error.status ?? 500 }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: { $transaction: (run: (tx: unknown) => Promise<unknown>) => run({ dataset: { create: mocks.create } }) },
}));
vi.mock("@/lib/dataset-limit", () => ({ guardDatasetLimit: mocks.guard }));
vi.mock("@/lib/storage", () => ({ storeObject: mocks.store, removeObject: mocks.remove }));
vi.mock("@/lib/ai/provider", () => ({ callAI: mocks.model }));
vi.mock("@/lib/system-config", () => ({
  uploadConfig: async () => ({ maxMb: 20, maxRows: 100, maxColumns: 10, imagesEnabled: true }),
  aiConfig: async () => ({ visionModel: "fixture" }),
}));
vi.mock("@/lib/security/moderation", () => ({ approvedModerationReplay: vi.fn(), reviewContent: vi.fn() }));

function request(settings: Record<string, string> = {}, file?: File) {
  const body = new FormData();
  const csv = "code,amount\n" + Array.from({ length: 10 }, (_, i) => "00" + (i || 1) + ',"￥1,280"').join("\n");
  body.set("file", file ?? new File([csv], "amounts.csv"));
  for (const [field, value] of Object.entries(settings)) body.set(field, value);
  return new Request("http://localhost/api/import", { method: "POST", body });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.create.mockImplementation(({ data: { rowCount, columnCount, status, healthScore } }) => ({ id: "sample", rowCount, columnCount, status, healthScore }));
  mocks.model.mockResolvedValue({ content: "{}" });
  mocks.remove.mockResolvedValue(undefined);
});

it("uses identical settings in preview and storage and keeps rows out of the upload response", async () => {
  const settings = { deduplicate: "true", fieldTypes: JSON.stringify({ code: "text", amount: "number" }) };
  const before = await preview(request(settings));
  expect(before.status).toBe(200);
  const result = await before.json();
  expect(result.rowCount).toBe(9);
  expect(result.preview.rows).toHaveLength(8);
  expect(result.preview.rows[0]).toEqual({ code: "001", amount: 1280 });
  expect(mocks.model).not.toHaveBeenCalled();
  expect(mocks.store).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.guard).not.toHaveBeenCalled();
  const saved = await upload(request(settings));
  expect(saved.status).toBe(201);
  expect(mocks.guard).toHaveBeenCalledWith({ dataset: { create: mocks.create } }, "user");
  const { dataset } = await saved.json();
  expect(dataset).toMatchObject({ id: "sample", status: "READY", rowCount: 9, columnCount: 2, healthScore: 100 });
  expect(dataset.evidence[0].content).not.toHaveProperty("rows");
  const { data, select } = mocks.create.mock.calls[0][0];
  expect(select).not.toHaveProperty("evidence");
  const content = data.evidence.create.content;
  expect(content.rows).toHaveLength(9);
  expect(content.profile).toEqual(result.profile);
  expect(content).toMatchObject({ duplicates: 1, deduplicate: true, fieldTypes: { code: "text", amount: "number" } });
});

it("keeps duplicates by default, with no duplicate deletion count", async () => {
  const response = await upload(request());
  expect(response.status).toBe(201);
  expect(mocks.create.mock.calls[0][0].data.evidence.create.content).toMatchObject({
    duplicates: 0, profile: { rowCount: 10, duplicateRows: 1, removedRows: 0 },
  });
});

it("rejects invalid client options before storing the original", async () => {
  const invalid: Record<string, string>[] = [{ fieldTypes: "[]" }, { fieldTypes: "{" }, { fieldTypes: '{"amount":"bool"}' }, { deduplicate: "yes" }];
  for (const settings of invalid) {
    expect((await upload(request(settings))).status).toBe(400);
  }
  expect(mocks.store).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
});

it("removes the original without inserting evidence if the quota guard rejects", async () => {
  mocks.guard.mockRejectedValueOnce({ status: 409 });
  expect((await upload(request())).status).toBe(409);
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.remove).toHaveBeenCalledWith(mocks.store.mock.calls[0][0]);
});

it("cleans up only the uploaded object on database failure", async () => {
  mocks.create.mockRejectedValueOnce(new Error("offline"));
  expect((await upload(request())).status).toBe(500);
  expect(mocks.remove).toHaveBeenCalledWith(mocks.store.mock.calls[0][0]);
});

it("keeps the OCR review summary without returning all extracted fields", async () => {
  const bytes = await readFile(new URL("../../../../data/test-materials/07-ocr-workshop.png", import.meta.url));
  mocks.model.mockResolvedValueOnce({ content: JSON.stringify({ text: "12%", fields: { rate: "12%" } }) });
  const response = await upload(request({}, new File([new Uint8Array(bytes)], "sample.png")));
  expect(response.status).toBe(201);
  const { dataset } = await response.json();
  expect(dataset.status).toBe("PROCESSING");
  expect(dataset.evidence[0].content).toEqual({ columns: ["rate"], duplicates: 0, ocr: { method: "vision-model", text: "12%", model: "fixture" } });
  expect(mocks.create.mock.calls[0][0].data.evidence.create.content.rows).toEqual([{ rate: "12%" }]);
});
