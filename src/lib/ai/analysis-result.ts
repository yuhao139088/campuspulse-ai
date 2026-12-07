import type { PeriodResult } from "./periods";

export type AnalysisAnomaly = {
  reason: string;
  value?: number;
  zScore?: number;
};

export type VerifiedAnomaly = { column: string; rowNumber: number; value: number; zScore: number; threshold: number };

export type AnalysisResult = {
  verifiedAnomalies?: VerifiedAnomaly[];
  period?: PeriodResult;
  knowledge?: { title: string; content: string; source: string; version?: number }[];
  mode?: string;
  model?: string;
  queryType?: string;
  answer: string;
  confidence?: number;
  tools: string[];
  evidence: string[];
  actionPlan: string[];
  anomalies: AnalysisAnomaly[];
  metrics?: { registration: { total: number }; attendance: { total: number }; conversion: number };
};

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function number(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function texts(value: unknown) {
  return Array.isArray(value) ? value.map(text).filter((item): item is string => item !== undefined) : [];
}

function periodResult(value: unknown): PeriodResult | undefined {
  const input = record(value);
  const column = text(input.column);
  if (!column) return undefined;
  const month = (value: unknown) => typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : null;
  const periods = Array.isArray(input.periods) ? input.periods.flatMap((item) => {
    const entry = record(item);
    const key = month(entry.month);
    const count = number(entry.rowCount);
    if (!key || count === undefined) return [];
    const rowNumbers = Array.isArray(entry.rowNumbers) ? entry.rowNumbers.filter((row): row is number => typeof row === "number" && Number.isSafeInteger(row) && row > 0) : [];
    return [{ month: key, rowCount: count, rowNumbers, numericCount: number(entry.numericCount) ?? null, total: number(entry.total) ?? null }];
  }) : [];
  return { column, metric: text(input.metric), firstMonth: month(input.firstMonth), lastMonth: month(input.lastMonth), missingMonths: texts(input.missingMonths).filter((key) => month(key) !== null), excludedRows: number(input.excludedRows) ?? 0, periods };
}

export function verifiedAnomaliesFromTraces(value: unknown): VerifiedAnomaly[] {
  if (!Array.isArray(value)) return [];
  const unique = new Map<string, VerifiedAnomaly>();
  for (const entry of value) {
    const trace = record(entry);
    if (trace.name !== "detect_anomalies" && trace.name !== "create_action_plan") continue;
    const result = trace.name === "detect_anomalies" ? trace.result : record(trace.result).anomalyCandidates;
    const column = text(record(trace.arguments).column);
    if (!column || !Array.isArray(result)) continue;
    for (const entry of result) {
      const candidate = record(entry);
      const index = number(candidate.rowIndex);
      const value = number(candidate.value);
      const zScore = number(candidate.zScore);
      if (index === undefined || !Number.isSafeInteger(index) || index < 0 || value === undefined || zScore === undefined || Math.abs(zScore) < 3.5) continue;
      unique.set(JSON.stringify([column, index]), { column, rowNumber: index + 1, value, zScore, threshold: 3.5 });
    }
  }
  return [...unique.values()].sort((left, right) => Math.abs(right.zScore) - Math.abs(left.zScore) || left.rowNumber - right.rowNumber).slice(0, 30);
}

export function normalizeAnalysisResult(value: unknown): AnalysisResult {
  const input = record(value);
  const metrics = record(input.metrics);
  const registration = number(record(metrics.registration).total);
  const attendance = number(record(metrics.attendance).total);
  const conversion = number(metrics.conversion);
  const confidence = number(input.confidence);
  const anomalies = Array.isArray(input.anomalies) ? input.anomalies.flatMap((item): AnalysisAnomaly[] => {
    const anomaly = record(item);
    const reason = text(item) ?? text(anomaly.reason) ?? text(anomaly.description) ?? text(anomaly.message) ?? text(anomaly.explanation);
    if (!reason) return [];
    return [{ reason, value: number(anomaly.value), zScore: number(anomaly.zScore) }];
  }) : [];

  return {
    ...(Array.isArray(input.traces) ? { verifiedAnomalies: verifiedAnomaliesFromTraces(input.traces) } : {}),
    ...(input.period ? { period: periodResult(input.period) } : {}),
    ...(Array.isArray(input.knowledge) ? { knowledge: input.knowledge.slice(0, 5).flatMap((value) => {
      const entry = record(value);
      const title = text(entry.title);
      const content = text(entry.content);
      const source = text(entry.source);
      return title && content && source ? [{ title, content, source, version: number(entry.version) }] : [];
    }) } : {}),
    mode: text(input.mode),
    model: text(input.model),
    queryType: text(input.queryType),
    answer: text(input.answer) ?? "",
    confidence: confidence === undefined ? undefined : Math.max(0, Math.min(1, confidence)),
    tools: texts(input.tools),
    evidence: texts(input.evidence),
    actionPlan: texts(input.actionPlan),
    anomalies,
    metrics: registration !== undefined && attendance !== undefined && conversion !== undefined
      ? { registration: { total: registration }, attendance: { total: attendance }, conversion }
      : undefined,
  };
}
