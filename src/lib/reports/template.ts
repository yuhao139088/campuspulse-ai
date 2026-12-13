import { dataRowLink } from "@/lib/evidence-link";
import { z } from "zod";

export const reportTemplate = z.object({
  heading: z.string().trim().max(60).default(""),
  introduction: z.string().trim().max(500).default(""),
  question: z.boolean().default(true),
  actions: z.boolean().default(true),
  references: z.boolean().default(true),
  rows: z.union([z.literal(10), z.literal(50), z.literal(100)]).default(100),
}).strict();
export type ReportTemplate = z.infer<typeof reportTemplate>;
export const standardTemplate = reportTemplate.parse({});
export const plain = (value: string) => value.replace(/\s+/g, " ").replace(/[\\`*_{}[\]<>#|~]/g, "\\$&");

export function rowEvidence(rows: number[], total: number, url: string, limit: number, locale: "zh" | "en") {
  const stored = [...new Set(rows)];
  const shown = stored.slice(0, limit);
  const links = shown.map(row => `[${row}](${dataRowLink(url,row)})`).join(", ") || "—";
  const notes = [];
  if (shown.length < stored.length) notes.push(locale === "zh" ? `模板截断，展示 ${shown.length}/${stored.length} 个已存行号` : `Template truncated to ${shown.length}/${stored.length} stored rows`);
  if (stored.length < total) notes.push(locale === "zh" ? `来源证据不完整，仅保存 ${stored.length}/${total} 个行号` : `Incomplete source evidence, only ${stored.length}/${total} row numbers saved`);
  return [links, ...notes].join(" · ");
}
