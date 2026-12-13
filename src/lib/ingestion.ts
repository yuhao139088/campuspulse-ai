import Papa from "papaparse";
import * as XLSX from "xlsx";
import { numericValue, profileFields, type DataRow, type FieldType } from "./ai/tools";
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
import { modelColumns } from "./ai/verified-answer";

export { numericValue };

export async function workbookSheets(file: File) {
  const limits = await uploadConfig();
  if (!file.size || file.size > limits.maxMb * 1024 * 1024) throw new ApiError(413, "Workbook exceeds upload limit / 工作簿超出上传大小限制");
  if (!/\.xlsx?$/i.test(file.name)) throw new ApiError(400, "Choose an Excel workbook / 请选择 Excel 工作簿");
  try { return XLSX.read(Buffer.from(await file.arrayBuffer()), { type: "buffer", bookSheets: true }).SheetNames; }
  catch { throw new ApiError(422, "Unable to read workbook / 无法读取工作簿"); }
}

export type ImportOptions = { deduplicate?: boolean; fieldTypes?: Record<string, FieldType>; preview?: boolean };

export function importOptions(form: FormData): ImportOptions {
  const flag = form.get("deduplicate");
  const raw = form.get("fieldTypes");
  if (flag !== null && flag !== "true" && flag !== "false") throw new ApiError(400, "Invalid duplicate option / 去重选项无效");
  try {
    if (raw !== null && (typeof raw !== "string" || raw.length > 65536)) throw new Error();
    const fieldTypes = raw === null ? {} : JSON.parse(raw);
    if (!fieldTypes || typeof fieldTypes !== "object" || Array.isArray(fieldTypes)
      || Object.values(fieldTypes).some((type) => type !== "number" && type !== "text" && type !== "date")) throw new Error();
    return { deduplicate: flag === "true", fieldTypes };
  } catch { throw new ApiError(400, "Invalid field types / 字段类型设置无效"); }
}

// Parse Excel's wall-clock values directly, without a server timezone conversion.
function excelDate(value: number, date1904: boolean) {
  const date = XLSX.SSF.parse_date_code(value, { date1904 });
  if (!date || !date.d || (date.y === 1900 && date.m === 2 && date.d === 29)) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = [date.y, pad(date.m), pad(date.d)].join("-");
  const fraction = Math.floor(date.u * 1000);
  return date.T || fraction ? day + "T" + [date.H, date.M, date.S].map(pad).join(":")
    + (fraction ? "." + String(fraction).padStart(3, "0") : "") : day;
}

function prepareRows(input: DataRow[], columns: string[], options: ImportOptions, date1904?: boolean) {
  const fieldTypes = options.fieldTypes ?? {};
  const overrides = Object.entries(fieldTypes);
  if (overrides.some(([field]) => !columns.includes(field))) throw new ApiError(400, "Unknown field / 字段不存在");
  const seen = new Set<string>();
  let duplicateRows = 0;
  const rows = input.filter((row) => {
    const key = JSON.stringify(row);
    if (seen.has(key)) { duplicateRows++; return !options.deduplicate; }
    seen.add(key);
    return true;
  });
  for (const row of rows) for (const [field, type] of overrides) {
    const cell = row[field];
    if (cell == null) continue;
    if (type === "text") row[field] = String(cell);
    if (type === "number") row[field] = numericValue(cell) ?? cell;
    if (type === "date" && typeof cell === "number" && date1904 !== undefined) row[field] = excelDate(cell, date1904) ?? cell;
  }
  const { profile, dateColumns, issues, outlierCells } = profileFields(rows, columns, fieldTypes, true);
  const dictionary = columns.map((field) => ({
    field, type: profile.numericColumns.includes(field) ? "number" : dateColumns.includes(field) ? "date" : "text", meaning: field,
  }));
  const duplicates = options.deduplicate ? duplicateRows : 0;
  return { rows, columns, dictionary, duplicates, fieldTypes, profile: { ...profile, dateColumns, issues, outlierCells, duplicateRows, removedRows: duplicates } };
}

export async function ingestFile(file: File, locale: string = "zh", actor?: { userId: string; spaceId: string }, signal?: AbortSignal, sheet?: string, options: ImportOptions = {}) {
  const limits = await uploadConfig();
  if (!file.size || file.size > limits.maxMb * 1024 * 1024) throw new ApiError(413, `Choose a nonempty file up to ${limits.maxMb} MB / 请选择不超过 ${limits.maxMb} MB 的非空文件`);
  const bytes = Buffer.from(await file.arrayBuffer());
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (["csv", "xlsx", "xls"].includes(extension ?? "")) {
    let sourceSheet: string | undefined;
    let date1904: boolean | undefined;
    const matrix = extension === "csv"
      ? (() => {
        const csv = Papa.parse<unknown[]>(bytes.toString("utf8").replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy" });
        if (csv.errors.some((error) => error.type === "Quotes")) throw new ApiError(422, "Invalid CSV quotes / CSV 引号格式错误");
        return csv.data;
      })()
      : (() => {
        let workbook: XLSX.WorkBook;
        try {
          workbook = XLSX.read(bytes, { type: "buffer", cellNF: true, cellText: false, sheetRows: limits.maxRows + 2, sheets: sheet || 0 });
        } catch { throw new ApiError(422, "Unable to read workbook / 无法读取工作簿"); }
        sourceSheet = sheet || workbook.SheetNames[0];
        if (!sourceSheet || !workbook.SheetNames.includes(sourceSheet) || !workbook.Sheets[sourceSheet]) throw new ApiError(400, "Worksheet not found / 未找到所选工作表");
        const ws = workbook.Sheets[sourceSheet];
        date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
        const range = XLSX.utils.decode_range(ws["!fullref"] || ws["!ref"] || "A1");
        if (range.e.r - range.s.r > limits.maxRows || range.e.c - range.s.c >= limits.maxColumns)
          throw new ApiError(413, "Worksheet exceeds row or column limit / 工作表超出行列数限制");
        for (const address of Object.keys(ws)) {
          const cell = ws[address];
          if (cell.t === "n" && cell.z && XLSX.SSF.is_date(cell.z) && /[dy]/i.test(cell.z.replace(/"[^"]*"/g, ""))) {
            const iso = excelDate(cell.v, date1904);
            if (iso) ws[address] = { t: "s", v: iso };
          }
        }
        return XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null, blankrows: false });
      })();
    if (matrix.length > limits.maxRows + 1) throw new ApiError(413, `Row limit exceeded / 数据行数超过限制 ${limits.maxRows}`);
    const [headers = [], ...body] = matrix;
    const columns = headers.map((value, index) => String(value ?? "").trim() || "column_" + (index + 1));
    if (!columns.length || columns.length > limits.maxColumns || new Set(columns).size !== columns.length) throw new ApiError(400, `Use unique headers, up to ${limits.maxColumns} columns / 表头须唯一，最多 ${limits.maxColumns} 列`);
    if (!body.length) throw new ApiError(422, "No data rows / 没有可导入的数据行");
    if (body.some((cells) => cells.length > columns.length)) throw new ApiError(422, "Extra columns found. Quote values containing commas / 存在多余列，含逗号的值请用双引号包裹");
    const input = body.map((cells) => Object.fromEntries(columns.map((name, index) => {
      const value = cells[index];
      const cleaned = typeof value === "string" ? value.trim() : value;
      return [name, cleaned === null || cleaned === undefined || cleaned === "" ? null : typeof cleaned === "number" ? cleaned : String(cleaned)];
    })));
    const prepared = prepareRows(input, columns, options, date1904);
    const { rows, profile, dictionary } = prepared;
    let summary = locale === "zh" ? rows.length + " 行，" + columns.length + " 列" : rows.length + " rows, " + columns.length + " columns";
    let mode = "local-profile";
    if (!options.preview) try {
      const allowedColumns = modelColumns(columns);
      const response = await callAI([{ role: "system", content: "Summarize and describe only the given dataset metadata in " + locale + ". Return JSON: {summary:string,dataDictionary:[{field,meaning,type}]}. Preserve exact field keys." }, { role: "user", content: JSON.stringify({ rowCount: profile.rowCount, columns: allowedColumns, numericColumns: profile.numericColumns.filter((column) => allowedColumns.includes(column)) }) }], { json: true });
      const ai = JSON.parse(response.content);
      summary = typeof ai.summary === "string" ? ai.summary : summary;
      if (Array.isArray(ai.dataDictionary)) for (const field of dictionary) { const match = ai.dataDictionary.find((item: { field?: string; meaning?: string }) => item.field === field.field); if (typeof match?.meaning === "string") field.meaning = match.meaning; }
      mode = "live";
    } catch { mode = "local-profile"; }
    return { sourceType: extension === "csv" ? "CSV" as const : "EXCEL" as const, ...prepared, summary, mode, bytes, sourceSheet, contentType: extension === "csv" ? "text/csv" : extension === "xls" ? "application/vnd.ms-excel" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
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
      try {
        const response = await callAI([{ role: "system", content: "Extract structured fields from this OCR text in " + locale + ". If the text contains a table, put it in fields.table as an array holding one object per data row keyed by the header cells, and keep every other field a scalar string. Do not invent text. Return JSON {text:string,fields:object}." }, { role: "user", content: extracted.text }], { json: true, signal });
        const structured = JSON.parse(response.content);
        extracted.fields = structured?.fields;
      } catch {
        signal?.throwIfAborted();
      }
    } finally { await rm(directory, { recursive: true, force: true }); }
  }
  let normalized = normalizeExtractedFields(extracted.fields);
  if ((!normalized.rows.length || !normalized.columns.length) && extracted.text?.trim()) {
    method = method === "vision-model" ? "vision-manual" : "tesseract-manual";
    const field = locale === "zh" ? "待整理文本" : "Text to organize";
    extracted.fields = { table: extracted.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => ({ [field]: line })) };
    normalized = normalizeExtractedFields(extracted.fields);
  }
  if (!normalized.rows.length || !normalized.columns.length) throw new ApiError(422, "Image text was read without usable structured records / 已识别文字，但未找到可用记录，请上传清晰的表格图片");
  if (normalized.rows.length > limits.maxRows) throw new ApiError(413, "Dataset exceeds the configured row limit: " + limits.maxRows);
  if (normalized.columns.length > limits.maxColumns) throw new ApiError(400, "Column headers must be unique, maximum " + limits.maxColumns);
  const rows = normalized.rows as DataRow[];
  const columns = normalized.columns;
  const config = replay ? undefined : await aiConfig();
  const manual = method.endsWith("-manual");
  const model = replay?.model ?? (method === "tesseract-manual" ? "Tesseract" : method.startsWith("vision-") ? config?.visionModel : config?.model) ?? "";
  if (actor) await reviewContent(actor, "imageText", "image_extraction", JSON.stringify({ text: extracted.text, fields: extracted.fields }), signal,
    { key: replayKey, data: { extracted, method, model } }, image);
  return { sourceType: "IMAGE" as const, ...prepareRows(rows, columns, options), summary: extracted.text ?? "", mode: manual ? "ocr-manual" : "live", ocr: { ...extracted, method, model }, bytes, contentType };
}
