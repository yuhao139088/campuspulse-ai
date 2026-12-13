import { readFile, writeFile } from "node:fs/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { callAI } from "./ai/provider";
import * as XLSX from "xlsx";
import { ingestFile, numericValue, type ImportOptions } from "./ingestion";
import { aggregateMetrics, inspectDataset } from "./ai/tools";
import { monthKey } from "./ai/periods";

vi.mock("node:child_process", () => ({
  execFile: vi.fn((_command: string, args: string[], _options: unknown, callback: (error: Error | null) => void) => {
    void writeFile(`${args[1]}.txt`, " 社团签到 \r\n\r\n 出席 27 人\r\n").then(() => callback(null), callback);
  }),
}));
vi.mock("./ai/provider", () => ({ callAI: vi.fn() }));
vi.mock("./system-config", () => ({
  uploadConfig: async () => ({ maxMb: 20, maxRows: 100, maxColumns: 10, imagesEnabled: true }),
  aiConfig: async () => ({ model: "text-fixture", visionModel: "vision-fixture" }),
}));
vi.mock("./security/moderation", () => ({ approvedModerationReplay: vi.fn(), reviewContent: vi.fn() }));

describe("tabular import", () => {
  const read = (source: File | string, options: ImportOptions = {}, sheet?: string) =>
    ingestFile(typeof source === "string" ? new File([source], "sample.csv") : source, "en", undefined, undefined, sheet, { preview: true, ...options });

  it("parses currency, grouping, signs and Excel-compatible percentages without coercing invalid values", () => {
    expect(["1,280", "￥ 1，280.50", "($2,100)", "-€7", "CNY 32", "12元", "12.5％", 0, ".25", "1e3"].map(numericValue))
      .toEqual([1280, 1280.5, -2100, -7, 32, 12, 0.125, 0, 0.25, 1000]);
    for (const invalid of ["", "  ", "1,2", "3,000,12", "0x11", "12%%", "1e999", "2026-03", null, true, {}, NaN, Infinity]) {
      expect(numericValue(invalid)).toBeNull();
    }
  });

  it("counts all four amounts and keeps repeated business records unless explicitly removed", async () => {
    const source = 'month,amount\n2025-01,"1,280"\n2025-01,100\n2025-01,100\n2025-01,400';
    const kept = await read(source);
    expect(kept).toMatchObject({ duplicates: 0, profile: { duplicateRows: 1, removedRows: 0, rowCount: 4, numericColumns: ["amount"], dateColumns: ["month"] } });
    expect(aggregateMetrics(kept.rows, "amount")).toMatchObject({ count: 4, total: 1880 });
    const cleaned = await read(source, { deduplicate: true });
    expect(cleaned).toMatchObject({ duplicates: 1, profile: { duplicateRows: 1, removedRows: 1, rowCount: 3 } });
    expect(aggregateMetrics(cleaned.rows, "amount").total).toBe(1780);
  });

  it("honors explicit types and preserves invalid values for review", async () => {
    const result = await read("id,rate,date\n0001,15%,2024-02-29\n0002,bad,2025-02-29\n0003,,2025-03", {
      fieldTypes: { id: "text", rate: "number", date: "date" },
    });
    expect(result.rows[0]).toEqual({ id: "0001", rate: 0.15, date: "2024-02-29" });
    expect(result.rows[1].rate).toBe("bad");
    expect(result.profile).toMatchObject({ missingCells: 1, invalidCells: 2, qualityScore: 67, numericColumns: ["rate"], dateColumns: ["date"] });
    expect(result.profile.issues).toContainEqual({ field: "date", kind: "invalid", count: 1, rows: [2] });
    expect(inspectDataset(result.rows, result.fieldTypes).qualityScore).toBe(67);
  });

  it("flags outliers and invalid amounts without removing them", async () => {
    const result = await read("amount\n10\n11\n9\n10\n1000\nbad");
    expect(result.profile).toMatchObject({ qualityScore: 83, invalidCells: 1, outlierCells: 1, rowCount: 6 });
    expect(result.profile.issues).toContainEqual({ field: "amount", kind: "outlier", count: 1, rows: [5] });
    expect(inspectDataset([]).qualityScore).toBe(0);
  });

  it("scores inferred calendar errors consistently when recomputing the profile", async () => {
    const result = await read("date\n2024年2月29日\n2025-03-01\n2025/01\n2025-02-29");
    expect(result.profile).toMatchObject({ dateColumns: ["date"], invalidCells: 1, qualityScore: 75 });
    expect(inspectDataset(result.rows).qualityScore).toBe(result.profile.qualityScore);
  });

  it.each([false, true])("reads selected sheet calendar cells in either Excel epoch (1904 = %s)", async (date1904) => {
    const serial = date1904 ? 44196 : 45658;
    const book = XLSX.utils.book_new();
    book.Workbook = { WBProps: { date1904 } };
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["other"], [1]]), "First");
    const sheet = XLSX.utils.aoa_to_sheet([["date", "clock", "amount", "raw", "rate"], [serial, serial + .75, serial, serial, .12]]);
    sheet.A2.z = "yyyy-mm-dd";
    sheet.B2.z = "yyyy-mm-dd hh:mm";
    sheet.E2.z = "0%";
    XLSX.utils.book_append_sheet(book, sheet, "Records");
    const file = new File([XLSX.write(book, { type: "array", bookType: "xlsx" })], "dates.xlsx");
    const result = await read(file, { fieldTypes: { raw: "date" } }, "Records");
    expect(result.rows[0]).toEqual({ date: "2025-01-01", clock: "2025-01-01T18:00:00", amount: serial, raw: "2025-01-01", rate: .12 });
    expect(monthKey(result.rows[0].date)).toBe("2025-01");
    expect(result.profile.numericColumns).toEqual(["amount", "rate"]);
    await expect(read(file, {}, "Unknown")).rejects.toMatchObject({ status: 400 });
  });

  it("rejects empty tables, invalid quotes, extra values and unknown field names", async () => {
    for (const csv of ["x,y\n", 'x,y\n"1,2', "x,y\n1,2,3"]) await expect(read(csv)).rejects.toMatchObject({ status: 422 });
    await expect(read("x\n1", { fieldTypes: { missing: "text" } })).rejects.toMatchObject({ status: 400 });
  });
});

describe("image import with OCR text and no usable fields", () => {
  beforeEach(() => { vi.resetAllMocks(); });

  async function importImage() {
    const bytes = await readFile(new URL("../../data/test-materials/07-ocr-workshop.png", import.meta.url));
    const result = await ingestFile(new File([new Uint8Array(bytes)], "workshop.png", { type: "image/png" }));
    expect(result.bytes).toEqual(bytes);
    expect(result).toMatchObject({
      sourceType: "IMAGE", mode: "ocr-manual", columns: ["待整理文本"],
      rows: [{ 待整理文本: "社团签到" }, { 待整理文本: "出席 27 人" }],
    });
    return result;
  }

  it("keeps the original and Tesseract text when both model requests fail", async () => {
    vi.mocked(callAI).mockRejectedValue(new Error("provider unavailable"));
    const result = await importImage();
    expect(execFile).toHaveBeenCalledOnce();
    expect(callAI).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ ocr: { text: "社团签到 \r\n\r\n 出席 27 人", method: "tesseract-manual", model: "Tesseract" } });
  });

  it("keeps readable vision text and skips Tesseract if the vision model returned empty fields", async () => {
    vi.mocked(callAI).mockResolvedValue({ content: JSON.stringify({ text: "社团签到\n出席 27 人", fields: {} }) } as Awaited<ReturnType<typeof callAI>>);
    const result = await importImage();
    expect(execFile).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ocr: { text: "社团签到\n出席 27 人", method: "vision-manual", model: "vision-fixture" } });
  });
});
