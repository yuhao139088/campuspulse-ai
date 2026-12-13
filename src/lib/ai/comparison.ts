import { aggregateMetrics, detectAnomalies, inspectDataset, type DataRow, type FieldType } from "./tools";
import { analyzePeriods, isDateField, mentionsField, monthKey, periodRequest } from "./periods";
import { recheckFigure, recheckPeriods, round } from "./recheck";
import { modelColumns } from "./verified-answer";
import type { AnalysisContext, Comparison } from "./comparison-types";
import { ApiError } from "../errors";

type Source = { document?: { fieldTypes?: Record<string,FieldType> }; dataset: { id: string; name: string }; rows: DataRow[] };
export function offsetMonth(month: string, offset: number) {
  const [year, part] = month.split("-").map(Number);
  const index = year * 12 + part - 1 + offset;
  return String(Math.floor(index / 12)).padStart(4, "0") + "-" + String(index % 12 + 1).padStart(2, "0");
}

function change(month: string, current: number | null, value: number | null) {
  const rate = current === null || value === null || value === 0 ? null : round((current - value) / Math.abs(value) * 100);
  return { month, value, percent: Number.isFinite(rate) ? rate : null };
}

function timeline(rows: DataRow[], column: string, metric: string, focus: string) {
  const months = Array.from({ length: 13 }, (_, i) => offsetMonth(focus, i - 12));
  const period = recheckPeriods(rows, analyzePeriods(rows, column, months, metric));
  const series = months.map(month => {
    const item = period.periods.find(entry => entry.month === month);
    return { month, total: item?.total ?? null, rowCount: item?.rowCount ?? 0, rowNumbers: item?.rowNumbers ?? [] };
  });
  const current = series[12].total;
  const previous = series[11].total;
  const initial = series[10].total;
  // OLS fitted at x = 3 for three equally spaced observations at x = 0, 1, 2.
  const estimate = current === null || previous === null || initial === null ? null
    : round((initial + previous + current) / 3 + current - initial);
  const swings = series.flatMap(({ month, total }, i) => {
    const { percent } = change(month, total, series[i - 1]?.total ?? null);
    return percent !== null && Math.abs(percent) >= 30 ? [{ month, percent }] : [];
  });
  return {
    column, focus, current, excludedRows: period.excludedRows, months: series, swings,
    mom: change(series[11].month, current, previous), yoy: change(series[0].month, current, series[0].total),
    forecast: { month: offsetMonth(focus, 1), value: Number.isFinite(estimate) ? estimate : null },
  };
}

export function wantsComparison(prompt: string) {
  return /同比|环比|趋势|预测|异常线索|离群|异常值|异常分析|\b(?:yoy|mom|year.over.year|month.over.month|trends?|forecast\w*|predict\w*|outliers?|anomalies)\b/i.test(prompt);
}

export function compareSources(sources: Source[], prompt: string, previous?: AnalysisContext): Comparison[] {
  const profiles = sources.map(({ rows, document }) => {
    const profile = inspectDataset(rows, document?.fieldTypes);
    const columns = modelColumns(profile.columns);
    const dates = columns.filter(isDateField);
    const named = dates.filter(field => mentionsField(prompt, field));
    const date = named.length === 1 ? named[0] : dates.length === 1 ? dates[0] : undefined;
    const metrics = modelColumns(profile.numericColumns).filter(field => !isDateField(field));
    return { date, metrics, columns, request: periodRequest(prompt, rows, columns, metrics) };
  });
  const common = profiles[0].metrics.filter(field => profiles.every(p => p.metrics.includes(field)));
  const explicit = [...new Set(profiles.flatMap(p => p.metrics.filter(field => mentionsField(prompt, field))))];
  const alias = /签到|出席|attendance|check[ -]?ins?/i.test(prompt)
    ? common.filter(field => /^(?:attendance|checked[ _-]?in|check[ _-]?ins|签到|签到人数|实际签到|出席人数)$/i.test(field)) : [];
  const selected = explicit.length ? explicit : alias.length ? alias : previous?.metric ? [previous.metric] : common;
  if (!selected.length || selected.length > 3 || selected.some(field => !common.includes(field))) {
    throw new ApiError(400, "Specify up to three shared numeric fields by name. / 请指定最多三个各表共有的同名数值字段");
  }
  const targets = new Set(profiles.flatMap(p => p.request?.months.at(-1) ?? []));
  if (targets.size > 1 || (!targets.size && !previous?.month && /\d\s*月/.test(prompt) && profiles.some(p => p.date))) {
    throw new ApiError(400, "Specify a single year and month (YYYY-MM). / 请写明要比较的年月（YYYY-MM）");
  }
  const requested = [...targets][0];
  const latest = profiles.reduce((last, { date }, i) => {
    if (date) for (const row of sources[i].rows) {
      const key = monthKey(row[date]);
      if (key && key > last) last = key;
    }
    return last;
  }, "");
  const reference = previous?.month || latest;
  const relative = /上个?月|previous month|last month/i.test(prompt) ? -1
    : /去年同期|same month last year/i.test(prompt) ? -12 : 0;
  const focus = requested || (/最新|latest/i.test(prompt) ? latest
    : reference && relative ? offsetMonth(reference, relative) : reference);
  return selected.map(metric => {
    let baseline: number | null = null;
    const observations = sources.map(({ dataset, rows }, index) => {
      const stats = aggregateMetrics(rows, metric);
      const checked = stats.count ? recheckFigure(rows, {
        kind: "aggregate", fields: [metric], count: stats.count, rowNumbers: [],
        values: [stats.total, stats.average, stats.min, stats.max],
      }) : null;
      const total = checked ? checked.values[0] : null;
      if (index === 0) baseline = total;
      const difference = index && total !== null && baseline !== null ? round(total - baseline) : null;
      const date = profiles[index].date;
      const outliers = detectAnomalies(rows, metric).sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore))
        .slice(0, 5).map(item => ({ row: item.rowIndex + 1, value: item.value, score: item.zScore }));
      return {
        id: dataset.id, name: dataset.name, rowCount: rows.length, total, count: stats.count,
        rowNumbers: checked?.rowNumbers ?? [], difference: Number.isFinite(difference) ? difference : null, outliers,
        timeline: date && focus ? timeline(rows, date, metric, focus) : null,
      };
    });
    return { metric, sources: observations, rechecked: true };
  });
}

// Never send contributing rows, data cells or file names to the model.
export function comparisonBrief(comparisons: Comparison[]) {
  return comparisons.map(({ metric, sources }) => ({
    metric, sources: sources.map(({ total, count, difference, timeline, outliers }, i) => ({
      source: i + 1, total, count, difference, outlierCandidates: outliers.length,
      ...(timeline && { focus: timeline.focus, current: timeline.current, mom: timeline.mom, yoy: timeline.yoy, forecast: timeline.forecast }),
    })),
  }));
}
