import { normalizeAnalysisResult } from "./analysis-result";

export function evidenceReport(title: string, locale: "zh" | "en", analysis: { id: string; prompt: string; answer: string; result: unknown; dataset: { id: string; name: string } }) {
  const labels = locale === "zh"
    ? { question: "复盘问题", answer: "分析结果", source: "核验来源", record: "已保存分析", dataset: "原始数据集", actions: "后续行动", statistics: "已核验统计", month: "月份", field: "指标", total: "合计", rows: "数据行", unavailable: "无有效数值", references: "检索到的参考资料" }
    : { question: "Review question", answer: "Analysis result", source: "Evidence", record: "Saved analysis", dataset: "Source dataset", actions: "Next actions", statistics: "Verified statistics", month: "Month", field: "Metric", total: "Total", rows: "Data row", unavailable: "No valid values", references: "Retrieved references" };
  const result = normalizeAnalysisResult(analysis.result);
  const plain = (value: string) => value.replace(/\s+/g, " ").replace(/[\\`*_{}\[\]<>#|~]/g, "\\$&");
  const datasetUrl = `/datasets/${encodeURIComponent(analysis.dataset.id)}`;
  const analysisUrl = `/analysis?analysis=${encodeURIComponent(analysis.id)}`;
  const period = result.period;
  const figures = period?.periods.length ? [
    `## ${labels.statistics}`, "", `| ${labels.month} | ${labels.field} | ${labels.total} | ${labels.rows} |`, "| --- | --- | ---: | --- |",
    ...period.periods.map((item) => `| ${item.month} | ${plain(period.metric ?? "—")} | ${item.total ?? labels.unavailable} | ${item.rowNumbers.slice(0, 10).map((row) => `[${row}](${datasetUrl}?row=${row}#data-preview)`).join(", ") || "—"}${item.rowCount > Math.min(item.rowNumbers.length, 10) ? ` (${item.rowCount})` : ""} |`), "",
  ] : [];
  const anomalies = result.verifiedAnomalies?.length ? [
    locale === "zh" ? "## 统计异常候选" : "## Statistical outlier candidates", "",
    locale === "zh" ? "候选记录需要人工核验。统计阈值不代表已证实错误。" : "Review each candidate against its source record before drawing conclusions.", "",
    ...result.verifiedAnomalies.map((item) => `- [${labels.rows} ${item.rowNumber}](${datasetUrl}?row=${item.rowNumber}#data-preview) · ${plain(item.column)} = ${item.value} · z = ${item.zScore} (|z| ≥ ${item.threshold})`), "",
  ] : [];
  return [
    `# ${plain(title)}`, "", `## ${labels.question}`, "", plain(analysis.prompt), "", `## ${labels.answer}`, "", result.answer || analysis.answer, "",
    ...figures, ...anomalies, `## ${labels.source}`, "", `- [${labels.record}](${analysisUrl})`, `- [${labels.dataset}](${datasetUrl}) · ${plain(analysis.dataset.name)}`, "",
    ...(result.knowledge?.length ? [`## ${labels.references}`, "", ...result.knowledge.map((reference) => `- ${plain(reference.title)}${reference.version ? ` · v${reference.version}` : ""}`), ""] : []),
    ...(result.actionPlan.length ? [`## ${labels.actions}`, "", ...result.actionPlan.map((action) => `- ${plain(action)}`), ""] : []),
  ].join("\n");
}
