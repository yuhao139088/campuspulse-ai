import { aggregateMetrics, numericValue, type DataRow } from "./tools";

export type PeriodResult = ReturnType<typeof analyzePeriods>;

export function monthKey(value: unknown) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})(?:[-/]|年)(\d{1,2})(?:(?:[-/](\d{1,2}))(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?|月(?:(\d{1,2})日)?)?$/.exec(value.trim());
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) return null;
  const day = match[3] ?? match[4];
  if (day && (Number(day) < 1 || Number(day) > new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate())) return null;
  return `${match[1]}-${match[2].padStart(2, "0")}`;
}

export function analyzePeriods(rows: DataRow[], column: string, months: string[], metric?: string) {
  const groups = new Map<string, { rows: DataRow[]; rowNumbers: number[] }>();
  rows.forEach((row, index) => {
    const month = monthKey(row[column]);
    if (!month) return;
    const group = groups.get(month) ?? { rows: [], rowNumbers: [] };
    group.rows.push(row);
    group.rowNumbers.push(index + 1);
    groups.set(month, group);
  });
  const availableMonths = [...groups.keys()].sort();
  return {
    column, metric,
    firstMonth: availableMonths.at(0) ?? null,
    lastMonth: availableMonths.at(-1) ?? null,
    missingMonths: months.filter((month) => !groups.has(month)),
    excludedRows: rows.length - [...groups.values()].reduce((total, group) => total + group.rows.length, 0),
    periods: months.flatMap((month) => {
      const group = groups.get(month);
      if (!group) return [];
      const stats = metric ? aggregateMetrics(group.rows, metric) : null;
      const contribution = metric ? group.rowNumbers.filter((_, index) => numericValue(group.rows[index][metric]) !== null) : group.rowNumbers;
      return [{ month, rowCount: group.rows.length, rowNumbers: contribution, numericCount: stats?.count ?? null, total: stats?.count ? stats.total : null, rowEvidenceVerified: true }];
    }),
  };
}

export function periodRequest(prompt: string, rows: DataRow[], columns: string[], numericColumns: string[]) {
  const dateColumns = columns.filter(isDateField);
  const namedColumns = dateColumns.filter((column) => mentionsField(prompt, column));
  const choices = namedColumns.length ? namedColumns : dateColumns;
  if (choices.length !== 1) return null;
  const column = choices[0];
  const years = new Set(rows.flatMap((row) => { const key = monthKey(row[column]); return key ? [key.slice(0, 4)] : []; }));
  const explicitMonths = [...prompt.matchAll(/\b(\d{4})\s*[-/](0?[1-9]|1[0-2])(?!\d)(?![-/]\d)/g)].map((match) => `${match[1]}-${match[2].padStart(2, "0")}`);
  const chineseMonths = [...prompt.matchAll(/(?:(\d{4})\s*年\s*)?(?<!\d)(0?[1-9]|1[0-2])\s*月(?!\s*\d+\s*[日号])/g)];
  const englishNames = "january february march april may june july august september october november december".split(" ");
  const englishMonths = [...prompt.matchAll(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\s*(\d{4})?\b/gi)];
  if (!explicitMonths.length && !chineseMonths.length && !englishMonths.length) return null;
  if (/(?:至|到|through|until|\bto\b).*(?:月|january|february|march|april|may|june|july|august|september|october|november|december|\d{4}[-/]\d)/i.test(prompt)) return null;
  const requests = [
    ...chineseMonths.map((match) => ({ year: match[1], month: Number(match[2]) })),
    ...englishMonths.map((match) => ({ year: match[2], month: englishNames.indexOf(match[1].toLowerCase()) + 1 })),
  ];
  const explicitYears = new Set([...explicitMonths.map((month) => month.slice(0, 4)), ...requests.flatMap(({ year }) => year ? [year] : [])]);
  const fallbackYear = explicitYears.size === 1 ? [...explicitYears][0] : !explicitYears.size && years.size === 1 ? [...years][0] : undefined;
  if (!fallbackYear && requests.some(({ year }) => !year)) return null;
  const months = [...new Set([...explicitMonths, ...requests.map(({ year, month }) => `${year ?? fallbackYear}-${String(month).padStart(2, "0")}`)])].sort();
  const namedMetrics = numericColumns.filter((field) => mentionsField(prompt, field));
  const attendanceMetrics = /签到|出席|attendance|check[ -]?ins?/i.test(prompt)
    ? numericColumns.filter((field) => /^(?:attendance|checked[ _-]?in|check[ _-]?ins|签到|签到人数|实际签到|出席人数)$/i.test(field)) : [];
  const matchingMetrics = namedMetrics.length ? namedMetrics : attendanceMetrics;
  const metric = matchingMetrics.length === 1 ? matchingMetrics[0] : undefined;
  const totalRequested = /总(?:数|量|额|人数|人次|计)|合计|一共|求和|\b(?:total|sum)\b/i.test(prompt);
  const directChineseTotal = /^(?:请(?:问|计算|统计))?\s*(?:(?:\d{4}\s*年\s*)?\d{1,2}\s*月|\d{4}-\d{1,2})(?:份|的)?\s*(?:活动)?\s*(?:实际)?(?:签到|出席)(?:人数|人次)?\s*(?:合计|总数|总人数|总人次|一共|求和)(?:是|为|有)?\s*(?:多少)?[\s？?。.!！]*$/.test(prompt.trim());
  const directEnglishTotal = /^(?:what is\s+(?:the\s+)?|calculate\s+(?:the\s+)?|show\s+(?:the\s+)?)?(?:total|sum(?: of)?)\s+(?:attendance|check[ -]?ins?|checkedin)\s+(?:for|in)\s+(?:\d{4}-\d{1,2}|(?:january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+\d{4})?)[\s?.!]*$/i.test(prompt.trim());
  return { column, months, metric, simpleTotal: months.length === 1 && Boolean(metric) && totalRequested && (directChineseTotal || directEnglishTotal) };
}

export function mentionsField(prompt: string, field: string) {
  return /[\u3400-\u9fff]/.test(field) ? prompt.includes(field)
    : new RegExp(`(?:^|[^a-z0-9_])${field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9_])`, "i").test(prompt);
}

export function isDateField(column: string) {
  return /(?:month|date|period|月份|日期|年月|时间|^月$)$/i.test(column.trim());
}
