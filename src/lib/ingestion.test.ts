import { readFile, writeFile } from "node:fs/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { callAI } from "./ai/provider";
import { ingestFile } from "./ingestion";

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
