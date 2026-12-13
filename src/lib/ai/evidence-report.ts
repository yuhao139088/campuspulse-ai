import { datasetLink, dataRowLink } from "@/lib/evidence-link";
import { plain, rowEvidence, standardTemplate, type ReportTemplate } from "../reports/template";
import { normalizeAnalysisResult } from "./analysis-result";

export function evidenceReport(title: string, locale: "zh" | "en", analysis: { id?: string; prompt: string; answer: string; result: unknown; dataset: { id: string; name: string } }, template: ReportTemplate = standardTemplate) {
  const labels = locale === "zh"
    ? { question: "复盘问题", answer: "分析结果", source: "核验来源", record: "已保存分析", dataset: "原始数据集", actions: "后续行动", statistics: "已核验统计", month: "月份", field: "指标", total: "合计", rows: "数据行", unavailable: "无有效数值", references: "检索到的参考资料" }
    : { question: "Review question", answer: "Analysis result", source: "Evidence", record: "Saved analysis", dataset: "Source dataset", actions: "Next actions", statistics: "Verified statistics", month: "Month", field: "Metric", total: "Total", rows: "Data row", unavailable: "No valid values", references: "Retrieved references" };
  const result = normalizeAnalysisResult(analysis.result);
  const datasetUrl = datasetLink(analysis.dataset.id, result.sourceVersions?.[analysis.dataset.id]);
  const recordLink = analysis.id ? [`- [${labels.record}](/analysis?analysis=${encodeURIComponent(analysis.id)})`] : [];
  const period = result.period;
  const rowLinks = (rows: number[], count: number) => rowEvidence(rows, count, datasetUrl, template.rows, locale);
  const figures = period?.periods.length ? [
    `## ${labels.statistics}`, "", `| ${labels.month} | ${labels.field} | ${labels.total} | ${labels.rows} |`, "| --- | --- | ---: | --- |",
    ...period.periods.map((item) => `| ${item.month} | ${plain(period.metric ?? labels.rows)} | ${period.metric ? item.total ?? labels.unavailable : item.rowCount} | ${rowLinks(item.rowNumbers, period.metric && item.rowEvidenceVerified ? item.numericCount ?? item.rowCount : item.rowCount)} (${period.metric && item.rowEvidenceVerified ? `${item.numericCount ?? 0}/${item.rowCount}` : item.rowCount}) |`), "",
  ] : [];
  const calculations = result.verifiedFigures?.length ? [
    locale === "zh" ? "## 工具计算与来源行" : "## Tool calculations and source rows", "",
    ...(result.verifiedFigures.some((figure) => figure.kind === "ratio") ? [locale === "zh" ? "比率使用舍入前的合计值计算，分子和分母最多显示两位小数。" : "Ratios use totals before rounding. Numerators and denominators display up to two decimal places.", ""] : []),
    ...result.verifiedFigures.map((figure) => {
      const [value, second, third, fourth] = figure.values;
      const display = figure.kind === "aggregate"
        ? (locale === "zh" ? `合计 ${value}，平均 ${second}，范围 ${third}–${fourth}` : `Total ${value}, average ${second}, range ${third}–${fourth}`)
        : (locale === "zh" ? `比率 ${value}%，分子 ${second}，分母 ${third}` : `Ratio ${value}%, numerator ${second}, denominator ${third}`);
      return `- ${plain(figure.fields.join(" / "))}${figure.group ? ` · ${plain(figure.group)}` : ""} · ${display} · ${labels.rows} ${rowLinks(figure.rowNumbers, figure.count)} (${figure.count})`;
    }), "",
  ] : [];
  const comparisons = result.comparisons?.flatMap(comparison => [
    locale === "zh" ? "## 数据集对比" : "## Dataset comparison", "",
    ...comparison.sources.map(source => `- ${plain(source.name)} · ${plain(comparison.metric)} · ${labels.total} ${source.total ?? labels.unavailable} · ${rowEvidence(source.rowNumbers, source.count, datasetLink(source.id, result.sourceVersions?.[source.id]), template.rows, locale)}`), "",
  ]) ?? [];
  const anomalies = result.verifiedAnomalies?.length ? [
    locale === "zh" ? "## 统计异常候选" : "## Statistical outlier candidates", "",
    locale === "zh" ? "候选记录需要人工核验。统计阈值不代表已证实错误。" : "Review each candidate against its source record before drawing conclusions.", "",
    ...result.verifiedAnomalies.map((item) => `- [${labels.rows} ${item.rowNumber}](${dataRowLink(datasetUrl,item.rowNumber)}) · ${plain(item.column)} = ${item.value} · z = ${item.zScore} (|z| ≥ ${item.threshold})`), "",
  ] : [];
  return [
    `# ${plain(title)}`, "",
    ...(template.introduction ? [plain(template.introduction), ""] : []),
    ...(template.question ? [`## ${labels.question}`, "", plain(analysis.prompt), ""] : []),
    `## ${plain(template.heading || labels.answer)}`, "", result.answer || analysis.answer, "",
    ...(!result.guarded && result.mode === "live" ? [locale === "zh" ? "历史分析正文中的数值需重新核验。" : "Verify figures in this historical summary by rerunning the analysis.", ""] : []),
    ...(result.partial ? [locale === "zh" ? "模型未完成说明，报告保留已完成的服务端计算与证据。" : "The model did not finish. This report includes completed server calculations and their evidence.", ""] : []),
    ...figures, ...calculations, ...comparisons, ...anomalies, `## ${labels.source}`, "", ...recordLink, `- [${labels.dataset}](${datasetUrl}) · ${plain(analysis.dataset.name)}`, "",
    ...(template.references && result.knowledge?.length ? [`## ${labels.references}`, "", ...result.knowledge.map((reference) => `- ${plain(reference.title)}${reference.version ? ` · v${reference.version}` : ""}`), ""] : []),
    ...(template.actions && result.actionPlan.length ? [`## ${labels.actions}`, "", ...result.actionPlan.map((action) => `- ${plain(action)}`), ""] : []),
  ].join("\n");
}
