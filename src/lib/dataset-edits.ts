import { z } from "zod";
import { ApiError } from "./errors";
import { profileFields, type FieldType, type DataRow } from "./ai/tools";

const index = z.number().int().nonnegative();
const cell = z.string().max(500).refine(value => !value.includes("\0")).transform(value => value.trim());
export const revisionNumber = z.number().int().positive().max(2147483646);
export const tableChange = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("edit"), version: revisionNumber,
    edits: z.array(z.strictObject({ row: index, field: z.string().min(1), value: cell })).max(2000).default([]),
    removed: z.array(index).max(1000).default([]),
    added: z.array(z.record(z.string().min(1), cell)).max(200).default([]),
  }),
  z.strictObject({ action: z.literal("rollback"), version: revisionNumber, target: revisionNumber }),
]);
export type TableChange = z.infer<typeof tableChange>;
export type TableContent = {
  columns: string[]; rows: DataRow[]; version?: number; fieldTypes?: Record<string, FieldType>;
  dictionary?: { field: string; meaning: string; type: string }[];
};

export function requireTable(value: unknown): TableContent {
  const table = value as TableContent | null;
  if (!Array.isArray(table?.columns) || !table.columns.length || !Array.isArray(table.rows) ||
      new Set(table.columns).size !== table.columns.length || !table.columns.every(field => typeof field === "string" && field)) {
    throw new ApiError(422, "Invalid table / 表格结构无效");
  }
  return table;
}

export function editTable(table: TableContent, change: Extract<TableChange, { action: "edit" }>, maxRows: number) {
  const { columns, rows } = table;
  const { edits, added, removed } = change;
  const fields = new Set(columns);
  const deleted = new Set(removed);
  if (deleted.size !== removed.length || removed.some(i => i >= rows.length)) {
    throw new ApiError(400, "Invalid row removal / 移除的行不存在或重复");
  }
  const count = rows.length - deleted.size + added.length;
  if (!count || (count > rows.length && count > maxRows)) {
    throw new ApiError(422, "Row count outside allowed range / 记录数超出范围或为空");
  }
  const changed = rows.slice();
  const seen = new Set<string>();
  let dirty = Boolean(added.length || removed.length);
  for (const { row, field, value } of edits) {
    const key = row + ":" + field;
    if (row >= rows.length || deleted.has(row) || !fields.has(field) || seen.has(key)) {
      throw new ApiError(400, "Unknown or conflicting cell / 单元格不存在或修改冲突");
    }
    seen.add(key);
    if (String(rows[row][field] ?? "") === value) continue;
    changed[row] = { ...changed[row], [field]: value || null };
    dirty = true;
  }
  if (!dirty) throw new ApiError(400, "No changes / 没有实际修改");
  const appended = added.map(row => {
    if (Object.keys(row).some(key => !fields.has(key)) || !Object.values(row).some(Boolean)) {
      throw new ApiError(400, "Invalid or empty new row / 新增行为空或字段不匹配");
    }
    return Object.fromEntries(columns.map(field => [field, Object.hasOwn(row, field) && row[field] || null]));
  });
  const result = changed.filter((_, i) => !deleted.has(i)).concat(appended);
  const { profile, issues, dateColumns, outlierCells } = profileFields(result, columns, table.fieldTypes, true);
  const meanings = new Map(table.dictionary?.map(item => [item.field, item.meaning]));
  const dictionary = columns.map(field => ({ field, meaning: meanings.get(field) || field, type: profile.numericColumns.includes(field) ? "number" : dateColumns.includes(field) ? "date" : "text" }));
  const summary = result.length + " 行 / rows · " + columns.length + " 列 / columns";
  const unique = new Set(result.map(row => JSON.stringify(columns.map(field => row[field] ?? null))));
  return { ...table, rows: result, profile: { ...profile, issues, dateColumns, outlierCells, duplicateRows: result.length - unique.size }, dictionary, summary };
}
