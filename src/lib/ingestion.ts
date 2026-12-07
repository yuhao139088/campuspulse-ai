import Papa from "papaparse";
import * as XLSX from "xlsx";
import { inspectDataset, type DataRow } from "./ai/tools";
import { callAI } from "./ai/provider";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { aiConfig, uploadConfig } from "./system-config";
import { ApiError } from "./errors";
import { normalizeExtractedFields } from "./extract-normalize";
import { approvedModerationReplay, reviewContent } from "./security/moderation";
import { rasterImageType } from "./raster-image";

export async function ingestFile(file: File, locale: string = "zh", actor?: { userId: string; spaceId: string }, signal?: AbortSignal) {
  const limits = await uploadConfig();
  if (!file.size || file.size > limits.maxMb * 1024 * 1024) throw new ApiError(413, "File exceeds the configured " + limits.maxMb + " MB limit");
  const bytes = Buffer.from(await file.arrayBuffer());
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (["csv", "xlsx", "xls"].includes(extension ?? "")) {
    const matrix = extension === "csv"
      ? Papa.parse<unknown[]>(bytes.toString("utf8").replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy" }).data
      : (() => { const workbook = XLSX.read(bytes, { type: "buffer" }); return XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[workbook.SheetNames[0]], { header: 1, defval: null }); })();
    if (matrix.length > limits.maxRows + 1) throw new ApiError(413, "Dataset exceeds the configured row limit: " + limits.maxRows);
    const [headers = [], ...body] = matrix;
    const columns = headers.map((value, index) => String(value ?? "").trim() || "column_" + (index + 1));
    if (!columns.length || columns.length > limits.maxColumns || new Set(columns).size !== columns.length) throw new ApiError(400, "Column headers must be unique, maximum " + limits.maxColumns);
    const seen = new Set<string>();
    let duplicates = 0;
    const rows = body.map((cells) => Object.fromEntries(columns.map((name, index) => {
      const value = cells[index];
      const cleaned = typeof value === "string" ? value.trim() : value;
      return [name, cleaned === null || cleaned === undefined || cleaned === "" ? null : typeof cleaned === "number" ? cleaned : String(cleaned)];
    }))).filter((row) => { const key = JSON.stringify(row); if (seen.has(key)) { duplicates++; return false; } seen.add(key); return true; }) as DataRow[];
    const profile = inspectDataset(rows);
    const dictionary = columns.map((field) => ({ field, type: profile.numericColumns.includes(field) ? "number" : "text", meaning: field }));
    let summary = rows.length + " rows, " + columns.length + " columns";
    let mode = "local-profile";
    try {
      const response = await callAI([{ role: "system", content: "Summarize and describe only the given data in " + locale + ". Return JSON: {summary:string,dataDictionary:[{field,meaning,type}]}. Preserve exact field keys." }, { role: "user", content: JSON.stringify({ profile, rows: rows.slice(0, 30) }) }], { json: true });
      const ai = JSON.parse(response.content);
      summary = typeof ai.summary === "string" ? ai.summary : summary;
      if (Array.isArray(ai.dataDictionary)) for (const field of dictionary) { const match = ai.dataDictionary.find((item: { field?: string; meaning?: string }) => item.field === field.field); if (typeof match?.meaning === "string") field.meaning = match.meaning; }
      mode = "live";
    } catch { mode = "local-profile"; }
    return { sourceType: extension === "csv" ? "CSV" as const : "EXCEL" as const, rows, columns, profile, dictionary, summary, duplicates, mode, bytes, contentType: extension === "csv" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  }
  if (!["png", "jpg", "jpeg", "webp"].includes(extension ?? "")) throw new ApiError(400, "Supported formats: CSV, Excel, PNG, JPEG, WebP");
  if (!limits.imagesEnabled) throw new ApiError(403, "Image imports are disabled by the system administrator");
  const contentType = extension === "png" ? "image/png" : extension === "webp" ? "image/webp" : "image/jpeg";
  if (rasterImageType(bytes) !== contentType) throw new ApiError(415, "Image format does not match the file / 图片内容与扩展名不一致");
  const image = { bytes, mimeType: contentType, name: file.name.slice(0, 120) };
  if (actor) await reviewContent(actor, "imageFile", "image_upload", image, signal);
  const replayKey = JSON.stringify([locale, contentType, createHash("sha256").update(bytes).digest("hex")]);
  type Extraction = { text?: string; fields?: Record<string, unknown>; confidence?: number };
  const replay = actor ? await approvedModerationReplay<{ extracted: Extraction; method: string; model: string }>(actor, "image_extraction", replayKey, "imageText") : null;
  let extracted: Extraction = replay?.extracted ?? {};
  let method = replay?.method ?? "vision-model";
  if (!replay) try {
    const response = await callAI([{ role: "system", content: "Read image text exactly; never guess. Return JSON {text:string,fields:object,confidence:number}. If the image contains a table, put it in fields.table as an array holding one object per data row keyed by the header cells, and keep every other field a scalar string. Include all readable text." }, { role: "user", content: [{ type: "image_url", image_url: { url: "data:" + contentType + ";base64," + bytes.toString("base64") } }] }], { json: true, signal });
    extracted = JSON.parse(response.content);
    if (!extracted.text?.trim()) throw new Error("No OCR text");
  } catch {
    signal?.throwIfAborted();
    method = "tesseract-and-ai";
    const directory = await mkdtemp(join(tmpdir(), "campuspulse-ocr-"));
    try {
      const input = directory + "/source-image";
      const output = directory + "/ocr";
      await writeFile(input, bytes);
      await promisify(execFile)(process.env.TESSERACT_PATH ?? "tesseract", [input, output, "-l", "chi_sim+eng"], { timeout: 45000, signal });
      extracted = { text: (await readFile(output + ".txt", "utf8")).trim(), fields: {} };
      if (!extracted.text) throw new ApiError(422, "No readable text found in this image / 未能从图片中识别出文字");
      let structured: { fields?: Record<string, unknown> };
      try {
        const response = await callAI([{ role: "system", content: "Extract structured fields from this OCR text in " + locale + ". If the text contains a table, put it in fields.table as an array holding one object per data row keyed by the header cells, and keep every other field a scalar string. Do not invent text. Return JSON {text:string,fields:object}." }, { role: "user", content: extracted.text }], { json: true, signal });
        structured = JSON.parse(response.content);
      } catch {
        signal?.throwIfAborted();
        throw new ApiError(503, "AI service unavailable for image extraction / AI 服务暂不可用，无法结构化图片内容");
      }
      extracted.fields = structured.fields && typeof structured.fields === "object" ? structured.fields : {};
    } finally { await rm(directory, { recursive: true, force: true }); }
  }
  const normalized = normalizeExtractedFields(extracted.fields);
  if (!normalized.rows.length || !normalized.columns.length) throw new ApiError(422, "Image text was read without usable structured records / 已识别文字，但未找到可用记录，请上传清晰的表格图片");
  if (normalized.rows.length > limits.maxRows) throw new ApiError(413, "Dataset exceeds the configured row limit: " + limits.maxRows);
  if (normalized.columns.length > limits.maxColumns) throw new ApiError(400, "Column headers must be unique, maximum " + limits.maxColumns);
  const rows = normalized.rows as DataRow[];
  const columns = normalized.columns;
  const config = replay ? undefined : await aiConfig();
  const model = replay?.model ?? (method === "vision-model" ? config?.visionModel : config?.model) ?? "";
  if (actor) await reviewContent(actor, "imageText", "image_extraction", JSON.stringify({ text: extracted.text, fields: extracted.fields }), signal,
    { key: replayKey, data: { extracted, method, model } }, image);
  const profile = inspectDataset(rows);
  const dictionary = columns.map((field) => ({ field, meaning: field, type: profile.numericColumns.includes(field) ? "number" : "text" }));
  return { sourceType: "IMAGE" as const, rows, columns, profile, dictionary, summary: extracted.text ?? "", duplicates: 0, mode: "live", ocr: { ...extracted, method, model }, bytes, contentType };
}
