import { datasetLink } from "@/lib/evidence-link";
import { z } from "zod";
import { monthKey } from "@/lib/ai/periods";
import { numericValue, type DataRow } from "@/lib/ai/tools";
import { modelColumns } from "@/lib/ai/verified-answer";
import { ApiError } from "@/lib/errors";
import { plain, reportTemplate, rowEvidence } from "./template";

export const scheduleConfig = z.object({
  title: z.string().trim().min(1).max(80),
  locale: z.enum(["zh", "en"]),
  cadence: z.enum(["weekly", "monthly"]),
  date: z.string().min(1).max(200),
  metric: z.string().max(200).default(""),
  template: reportTemplate.prefault({}),
});
export type Config = z.infer<typeof scheduleConfig>;
type Cadence = Config["cadence"];
const iso = (date: Date) => date.toISOString().slice(0, 10);

// 08:00 Asia/Shanghai is midnight UTC. Use calendar boundaries, including late retries.
export function nextRun(now: Date, cadence: Cadence) {
  const date = new Date(now);
  date.setUTCHours(0, 0, 0, 0);
  if (cadence === "weekly") date.setUTCDate(date.getUTCDate() + 7 - (date.getUTCDay() + 6) % 7);
  else date.setUTCMonth(date.getUTCMonth() + 1, 1);
  return date;
}

export function periodWindow(due: Date, cadence: Cadence) {
  const start = new Date(due);
  const end = new Date(due);
  end.setUTCDate(end.getUTCDate() - 1);
  if (cadence === "weekly") start.setUTCDate(start.getUTCDate() - 7);
  else start.setUTCMonth(start.getUTCMonth() - 1, 1);
  return { start: iso(start), end: iso(end) };
}

function calendarDay(value: unknown, cadence: Cadence) {
  if (typeof value !== "string") return null;
  const month = monthKey(value);
  if (!month) return null;
  const day = /^\d{4}(?:[-/]\d{1,2}[-/]|年\d{1,2}月)(\d{1,2})/.exec(value.trim())?.[1];
  if (!day && cadence === "weekly") return null;
  return month + "-" + (day ?? "1").padStart(2, "0");
}

export function reportFields(rows: DataRow[]) {
  return modelColumns([...new Set(rows.flatMap(row => Object.keys(row)))]).filter(field => field && field.length <= 200);
}

export function validateFields(rows: DataRow[], config: Config) {
  const columns = reportFields(rows);
  if (!columns.includes(config.date) || !rows.some(row => calendarDay(row[config.date], config.cadence))
    || (config.metric && (!columns.includes(config.metric) || !rows.some(row => numericValue(row[config.metric]) !== null)))) {
    throw new ApiError(400, "Check the date and numeric columns. Weekly reports need full dates / 请核对日期列和数值列，周报需要完整日期");
  }
}

export function periodicReport(rows: DataRow[], datasetId: string, due: Date, config: Config, version?: number) {
  validateFields(rows, config);
  const { start, end } = periodWindow(due, config.cadence);
  const { template, locale, metric } = config;
  const zh = locale === "zh";
  const evidence: number[] = [];
  let count = 0, invalid = 0, sum = 0;
  rows.forEach((row, index) => {
    const date = calendarDay(row[config.date], config.cadence);
    if (!date) { invalid++; return; }
    if (date < start || date > end) return;
    count++;
    const value = metric ? numericValue(row[metric]) : 1;
    if (value === null) return;
    evidence.push(index + 1);
    sum += value;
  });
  const total = Math.round(sum * 100) / 100;
  if (!Number.isFinite(total)) throw new ApiError(422, "Numeric overflow / 数值超出范围");
  const label = config.cadence === "weekly" ? (zh ? "周报" : "Weekly") : (zh ? "月报" : "Monthly");
  const title = `${config.title} · ${label} · ${start} – ${end}`;
  const url = datasetLink(datasetId,version);
  const markdown = [
    "# " + plain(title), plain(template.introduction),
    "## " + plain(template.heading || (zh ? "周期统计" : "Period summary")),
    zh ? `按「${plain(config.date)}」统计，本期 ${count} 行。全表日期缺失或无效 ${invalid} 行。` :
      `${count} records in this period by ${plain(config.date)}. Missing or invalid dates across the dataset: ${invalid}.`,
    metric && (zh ? `${plain(metric)} 合计 ${evidence.length ? total : "无有效数值"}（有效 ${evidence.length}/${count}）` :
      `${plain(metric)} total: ${evidence.length ? total : "No valid values"} (${evidence.length}/${count} valid)`),
    template.actions && (invalid || count > evidence.length) ? (zh ? "请核对缺失或无效的日期和指标。" : "Review missing or invalid dates and metric values.") : "",
    zh ? "## 核验来源" : "## Evidence",
    `[${zh ? "原始数据集" : "Dataset"}](${url}) · ${rowEvidence(evidence, evidence.length, url, template.rows, locale)}`,
  ].filter(Boolean).join("\n\n");
  return { title, markdown, rows: evidence };
}
