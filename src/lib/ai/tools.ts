export type DataRow = Record<string, string | number | null | undefined>;

export type DatasetProfile = {
  rowCount: number;
  columns: string[];
  missingCells: number;
  invalidCells: number;
  numericColumns: string[];
  qualityScore: number;
};

export type Anomaly = {
  rowIndex: number;
  value: number;
  zScore: number;
  reason: string;
};

/** Percentages use Excel's fractional units. Never coerce blanks or malformed groups to zero. */
export function numericValue(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  let raw = value.trim();
  if (!raw || raw.length > 128) return null;
  raw = raw.replace(/，/g, ",").replace(/％/g, "%").replace(/−/g, "-");
  const accounting = raw.startsWith("(") && raw.endsWith(")");
  if (accounting) raw = raw.slice(1, -1).trim();
  const match = /^(?:([+-])\s*)?(?:(¥|￥|\$|€|£|CNY|RMB|USD|EUR|GBP|人民币)\s*(?:([+-])\s*)?)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)([Ee][+-]?\d+)?\s*(%|元|CNY|RMB|USD|EUR|GBP)?$/i.exec(raw);
  if (!match) return null;
  const [, before, currency, after, digits, exponent, suffix] = match;
  if ((before && after) || (accounting && (before || after))) return null;
  if (currency && suffix && !(suffix === "元" && /^(¥|￥|CNY|RMB|人民币)$/i.test(currency))) return null;
  const amount = Number(digits.replace(/,/g, "") + (exponent ?? ""));
  if (!Number.isFinite(amount)) return null;
  const signed = accounting || before === "-" || after === "-" ? -amount : amount;
  return suffix === "%" ? signed / 100 : signed;
}

export type FieldType = "text" | "number" | "date";
export type FieldIssue = { field: string; kind: "missing" | "invalid" | "outlier"; count: number; rows: number[] };

export function profileFields(rows: DataRow[], columns: string[], overrides: Record<string, FieldType> = {}, diagnostics = false) {
  const numericColumns: string[] = [];
  const dateColumns: string[] = [];
  const issues: FieldIssue[] = [];
  let missingCells = 0, invalidCells = 0, outlierCells = 0;
  for (const field of columns) {
    const missing: number[] = [], badNumbers: number[] = [], badDates: number[] = [];
    for (const [index, row] of rows.entries()) {
      const cell = Object.hasOwn(row, field) ? row[field] : null;
      if (cell == null || (typeof cell === "string" && !cell.trim())) missing.push(index + 1);
      else {
        if (numericValue(cell) === null) badNumbers.push(index + 1);
        if (!isCalendarDate(cell)) badDates.push(index + 1);
      }
    }
    const present = rows.length - missing.length;
    const inferred = present && badNumbers.length / present <= 0.3 ? "number"
      : present && badDates.length / present <= 0.3 ? "date" : "text";
    const type = Object.hasOwn(overrides, field) ? overrides[field] : inferred;
    if (type === "number") numericColumns.push(field);
    if (type === "date") dateColumns.push(field);
    const invalid = type === "number" ? badNumbers : type === "date" ? badDates : [];
    missingCells += missing.length;
    invalidCells += invalid.length;
    if (diagnostics) {
      const outliers = type === "number" ? detectAnomalies(rows, field).map((item) => item.rowIndex + 1) : [];
      outlierCells += outliers.length;
      for (const [kind, indices] of [["missing", missing], ["invalid", invalid], ["outlier", outliers]] as const) {
        if (indices.length) issues.push({ field, kind, count: indices.length, rows: indices.slice(0, 5) });
      }
    }
  }
  const total = rows.length * columns.length;
  const errors = missingCells + invalidCells;
  const qualityScore = total ? Math.min(errors ? 99 : 100, Math.round(100 * (1 - errors / total))) : 0;
  const profile: DatasetProfile = { rowCount: rows.length, columns, missingCells, invalidCells, numericColumns, qualityScore };
  return { profile, issues, dateColumns, outlierCells };
}

export function isCalendarDate(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const text = value.trim();
  const parts = /^(\d{4})年(\d{1,2})月(?:(\d{1,2})日)?$/.exec(text)
    ?? /^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?)?$/.exec(text);
  if (!parts) return false;
  const year = Number(parts[1]), month = Number(parts[2]), day = Number(parts[3] ?? 1);
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function inspectDataset(rows: DataRow[], overrides: Record<string, FieldType> = {}): DatasetProfile {
  const fields = new Set<string>();
  for (const row of rows) for (const key of Object.keys(row)) fields.add(key);
  return profileFields(rows, [...fields], overrides).profile;
}

export function aggregateMetrics(rows: DataRow[], metricColumn: string) {
  let count = 0, total = 0, min = Infinity, max = -Infinity;
  for (const row of rows) {
    const value = numericValue(row[metricColumn]);
    if (value === null) continue;
    count++;
    total += value;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { metricColumn, count, total: Math.round(total * 100) / 100,
    average: count ? Math.round((total / count) * 100) / 100 : 0, min: count ? min : 0, max: count ? max : 0 };
}

export function calculateRatio(rows: DataRow[], numeratorColumn: string, denominatorColumn: string, groupBy?: string, includeEvidence = false) {
  const groups = new Map<string, { value: DataRow[string]; numerator: number; denominator: number; validRows: number; excludedRows: number; rowNumbers: number[] }>();
  for (const [index, row] of rows.entries()) {
    const numerator = numericValue(row[numeratorColumn]);
    const denominator = numericValue(row[denominatorColumn]);
    const value = groupBy ? row[groupBy] : "all";
    const missing = value === null || value === undefined || value === "";
    const key = groupBy ? (missing ? "missing:" : `${typeof value}:`) + String(value) : "all";
    const totals = groups.get(key) ?? { value, numerator: 0, denominator: 0, validRows: 0, excludedRows: 0, rowNumbers: [] };
    if (numerator === null || denominator === null || denominator === 0) {
      totals.excludedRows += 1;
    } else {
      totals.numerator += numerator;
      totals.denominator += denominator;
      totals.validRows += 1;
      if (includeEvidence && totals.rowNumbers.length < 100) totals.rowNumbers.push(index + 1);
    }
    groups.set(key, totals);
  }
  const entries = [...groups.entries()];
  const labels = entries.map(([, values]) => values.value === null || values.value === undefined || values.value === "" ? "(missing)" : String(values.value));
  const labelCounts = new Map<string, number>();
  for (const label of labels) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  const results = entries.map(([, values], index) => ({
    group: (labelCounts.get(labels[index]) ?? 0) > 1
      ? `${labels[index]} [${values.value === null || values.value === undefined || values.value === "" ? "missing" : typeof values.value}]`
      : labels[index],
    numerator: Math.round(values.numerator * 100) / 100,
    denominator: Math.round(values.denominator * 100) / 100,
    ratioPercent: values.denominator ? Math.round((values.numerator / values.denominator) * 10000) / 100 : null,
    validRows: values.validRows,
    excludedRows: values.excludedRows,
    ...(includeEvidence ? { rowNumbers: values.rowNumbers } : {}),
  }));
  return { numeratorColumn, denominatorColumn, groupBy: groupBy ?? null, results };
}

export function detectAnomalies(rows: DataRow[], metricColumn: string): Anomaly[] {
  const values = rows.map((row) => numericValue(row[metricColumn]));
  const validValues = values.filter((value): value is number => value !== null);
  if (validValues.length < 5) return [];
  const sortedValues = [...validValues].sort((left, right) => left - right);
  const median = (values: number[]) => {
    const middle = Math.floor(values.length / 2);
    return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
  };
  const center = median(sortedValues);
  const deviations = sortedValues.map((value) => Math.abs(value - center)).sort((left, right) => left - right);
  const medianDeviation = median(deviations);
  return values.flatMap((value, rowIndex) => {
    if (value === null) return [];
    const scale = medianDeviation || Math.max(Math.abs(center) * 0.01, 1);
    const zScore = 0.6745 * (value - center) / scale;
    return Math.abs(zScore) >= 3.5 ? [{ rowIndex, value, zScore: Math.round(zScore * 100) / 100, reason: zScore > 0 ? "明显高于整体中位数" : "明显低于整体中位数" }] : [];
  });
}

export function createActionPlan(anomalies: Anomaly[], locale: "zh" | "en", metricColumn: string, observationCount: number) {
  if (observationCount < 5) {
    return locale === "en"
      ? [`Only ${observationCount} numeric observation(s) are available for “${metricColumn}”; at least 5 are required for this outlier screen.`, "Verify that the selected field and its units match the source file."]
      : [`当前仅有 ${observationCount} 个“${metricColumn}”有效数值，本异常筛查至少需要 5 个观察值。`, "请核对所选字段及单位是否与原始文件一致。"];
  }

  if (anomalies.length) {
    const rows = anomalies.slice(0, 5).map((item) => `${item.rowIndex + 1} (${item.value}, z=${item.zScore})`).join(", ");
    return locale === "en"
      ? [`Review source records for ${anomalies.length} “${metricColumn}” outlier candidate(s), including row(s) ${rows}.`, "Check missing values, units and recording rules before interpreting the candidates.", "Compare relevant activity groups and document context before changing operations."]
      : [`复核“${metricColumn}”的 ${anomalies.length} 个异常候选（数据行：${rows}），先对照原始记录。`, "检查缺失值、单位和录入规则，再解释这些候选。", "结合活动分组与实际背景复核后，再决定是否调整运营。"];
  }

  return locale === "en"
      ? [`No “${metricColumn}” values crossed the current z-score threshold in ${observationCount} observations; this does not establish that every record is valid.`, "Continue monitoring with the same field definition and review source records when context changes."]
    : [`在 ${observationCount} 个“${metricColumn}”有效数值中，没有数值超过当前 z-score 阈值；这不代表所有记录均无问题。`, "建议保持字段口径一致并持续观察，出现背景变化时复核原始记录。"];
}
