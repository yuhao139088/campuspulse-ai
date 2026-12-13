import { numericValue, type DataRow } from "./tools";
import type { VerifiedFigure } from "./analysis-result";
import { monthKey, type PeriodResult } from "./periods";
import { ApiError } from "../errors";

export function round(value: number) {
  return Math.round(value * 100) / 100;
}

function verify(ok: boolean) {
  if (!ok) throw new ApiError(422, "Calculation mismatch or overflow. Check the source values. / 计算复核不一致或数值溢出，请检查源数据");
}

// Re-read the source in row order, independent of the aggregate and ratio tools.
// A group's first contributing row identifies its typed key even for duplicate display labels.
export function recheckFigure(rows: DataRow[], figure: VerifiedFigure, groupBy?: string): VerifiedFigure {
  const [field, divisor] = figure.fields;
  const sample = rows[figure.rowNumbers[0] - 1];
  if (groupBy) verify(Boolean(sample));
  const rowNumbers: number[] = [];
  let total = 0, denominator = 0, min = Infinity, max = -Infinity;
  rows.forEach((row, index) => {
    if (groupBy && row[groupBy] !== sample[groupBy]) return;
    const value = numericValue(row[field]);
    const base = divisor ? numericValue(row[divisor]) : 1;
    if (value === null || base === null || base === 0) return;
    rowNumbers.push(index + 1);
    total += value;
    denominator += base;
    min = Math.min(min, value);
    max = Math.max(max, value);
  });
  const expected = divisor
    ? [Math.round(total / denominator * 10000) / 100, round(total), round(denominator)]
    : [round(total), round(total / rowNumbers.length), min, max];
  verify(rowNumbers.length === figure.count && expected.every((value, i) => Number.isFinite(value) && value === figure.values[i]));
  return { ...figure, rowNumbers, rechecked: true };
}

export function recheckPeriods(rows: DataRow[], result: PeriodResult) {
  const lookup = new Map(result.periods.map(item => [item.month, { item, count: 0, sum: 0, valid: 0 }]));
  const missing = new Set(result.missingMonths);
  rows.forEach((row, index) => {
    const key = monthKey(row[result.column]);
    if (!key) return;
    verify(!missing.has(key));
    const bucket = lookup.get(key);
    if (!bucket) return;
    bucket.count++;
    const value = result.metric ? numericValue(row[result.metric]) : 1;
    if (value === null) return;
    verify(bucket.item.rowNumbers[bucket.valid++] === index + 1);
    bucket.sum += value;
  });
  for (const { item, count, sum, valid } of lookup.values()) {
    verify(count === item.rowCount && valid === item.rowNumbers.length && Number.isFinite(round(sum)));
    if (result.metric) verify(item.numericCount === valid && item.total === (valid ? round(sum) : null));
  }
  return result;
}
