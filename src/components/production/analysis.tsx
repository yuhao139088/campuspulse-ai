"use client";
import StatusPage from "@/components/status-page";
import { useActionDialog } from "@/components/action-dialog";
import { datasetLink, dataRowLink } from "@/lib/evidence-link";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { WorkspaceShell } from "@/components/workspace-shell";
import { normalizeAnalysisResult, type AnalysisResult } from "@/lib/ai/analysis-result";
import { streamAnalysis, type AnalysisStage } from "@/lib/ai/analysis-progress";
import { Dataset, DatasetSelect, request, useResource, useText, Notice } from "./shared";
import styles from "./analysis.module.css";
import { ComparisonEvidence, EvidenceRows } from "./analysis-evidence";
import { KnowledgeReferences } from "./knowledge-references";

type AnalysisSummary = { id: string; prompt: string; dataset: { id: string; name: string }; createdAt: string };
type ShownAnalysis = { id?: string; prompt: string; dataset: AnalysisSummary["dataset"]; result: AnalysisResult };

export default function ProductionAnalysis() {
  const { text, locale } = useText();
  const { ask, confirmation } = useActionDialog();
  const datasets = useResource<{ datasets: Dataset[]; source?: string }>("/api/datasets");
  const history = useResource<{ analyses: AnalysisSummary[]; canEdit?: boolean }>("/api/ai/analyze");
  const [datasetId, setDatasetId] = useState("");
  const [additional, setAdditional] = useState<string[]>([]);
  const [followUp, setFollowUp] = useState(false);
  const ready = datasets.data?.datasets.filter(item => item.status === "READY") ?? [];
  const selection = [datasetId, ...additional];
  const valid = selection.every(id => ready.some(item => item.id === id));
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<AnalysisStage | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [canStop, setCanStop] = useState(false);
  const [failure, setFailure] = useState("");
  const [answer, setAnswer] = useState<ShownAnalysis | null>(null);
  const [savedActions, setSavedActions] = useState<string[]>([]);
  const [savingAction, setSavingAction] = useState("");
  const generation = useRef(0);
  const inFlight = useRef<AbortController | null>(null);

  async function openAnalysis(id: string) {
    const operation = ++generation.current;
    setBusy(true);
    setCancelled(false);
    setFailure("");
    try {
      const { analysis } = await request<{ analysis: AnalysisSummary & { result: unknown; answer: string } }>(`/api/ai/analyze?id=${encodeURIComponent(id)}`);
      if (generation.current !== operation) return;
      const result = normalizeAnalysisResult(analysis.result);
      setAnswer({ ...analysis, result: { ...result, answer: result.answer || analysis.answer } });
      setDatasetId(analysis.dataset.id);
      setAdditional(result.comparisons?.[0]?.sources.slice(1).map(s => s.id) ?? []);
      setFollowUp(false);
      setPrompt(analysis.prompt);
    } catch (problem) {
      if (generation.current === operation) setFailure(problem instanceof Error ? problem.message : "Analysis unavailable");
    } finally {
      if (generation.current === operation) setBusy(false);
    }
  }

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const operations = generation;
    const requests = inFlight;
    const timer = window.setTimeout(() => {
      const analysis = query.get("analysis");
      if (analysis) void openAnalysis(analysis);
      else setDatasetId(query.get("dataset") ?? "");
    }, 0);
    return () => { window.clearTimeout(timer); operations.current++; requests.current?.abort(); };
  }, []);

  function removeAnalysis(item: AnalysisSummary) {
    ask({
      title: text("删除已保存的分析", "Delete saved analysis"),
      subject: item.prompt,
      description: text("删除后无法恢复。已生成的报告和任务会保留，但不再关联这份分析。", "This cannot be undone. Reports and tasks already created stay, but no longer link to this analysis."),
      button: text("确认删除", "Delete analysis"),
      danger: true,
      run: async () => {
        await request(`/api/ai/analyze?id=${encodeURIComponent(item.id)}`, "DELETE");
        if (answer?.id === item.id) { setAnswer(null); setFollowUp(false); }
        await history.refresh();
      },
    });
  }

  async function analyze() {
    const dataset = ready.find((item) => item.id === datasetId);
    const submittedPrompt = prompt.trim();
    if (!submittedPrompt || !dataset || !valid || busy) return;
    const operation = ++generation.current;
    const controller = new AbortController();
    inFlight.current = controller;
    setCanStop(true);
    setBusy(true);
    setCancelled(false);
    setFailure("");
    try {
      const payload = await streamAnalysis<{ id?: string; datasetId?: string; datasetIds?: string[] }>({ datasetId: dataset.id, datasetIds: selection, parentAnalysisId: followUp ? answer?.id : undefined, prompt: submittedPrompt, locale }, (progress) => {
        if (generation.current === operation) setStage(progress);
      }, controller.signal);
      if (generation.current !== operation) return;
      if ((payload.datasetId && payload.datasetId !== dataset.id) || (additional.length && JSON.stringify(payload.datasetIds) !== JSON.stringify(selection))) throw new Error(text("分析结果的数据来源不一致。", "The result references a different dataset."));
      setAnswer({ id: payload.id, prompt: submittedPrompt, dataset, result: normalizeAnalysisResult(payload) });
      setFollowUp(false);
      await history.refresh();
    } catch (problem) {
      if (generation.current === operation && !controller.signal.aborted) setFailure(problem instanceof Error ? problem.message : "Analysis failed");
    } finally {
      if (generation.current === operation) { setBusy(false); setStage(null); setCanStop(false); }
      if (inFlight.current === controller) inFlight.current = null;
    }
  }

  async function saveAction(action: string, key: string) {
    if (!answer || savingAction) return;
    setSavingAction(key);
    setFailure("");
    try {
      await request("/api/tasks", "POST", { title: action, analysisId: answer.id });
      setSavedActions((saved) => [...saved, key]);
    } catch (problem) { setFailure(problem instanceof Error ? problem.message : "Unable to save task"); }
    finally { setSavingAction(""); }
  }

  const result = answer?.result;
  const period = result?.period;
  const beginFollowUp = () => {
    if (!answer?.id) return;
    setDatasetId(answer.dataset.id);
    setAdditional(answer.result.comparisons?.[0]?.sources.slice(1).map(s => s.id) ?? []);
    setPrompt("");
    setFollowUp(true);
    document.getElementById("analysis-question")?.focus();
  };
  const sourcePath = answer ? datasetLink(answer.dataset.id, result?.sourceVersions?.[answer.dataset.id]) : "";
  const reportQuery = answer ? new URLSearchParams({ dataset: answer.dataset.id, ...(answer.id ? { analysis: answer.id } : {}) }) : null;
  const canvasQuery = answer ? new URLSearchParams({ dataset: answer.dataset.id, ...(period?.metric ? { category: period.column, metric: period.metric } : {}) }) : null;
  const stageLabel = { reviewing_input: text("正在检查分析问题…", "Checking the analysis request…"), reviewing_output: text("正在审核分析结果…", "Reviewing the analysis result…"), loading: text("正在读取数据集…", "Loading dataset…"), statistics: text("正在检查字段与计算统计…", "Checking fields and computing statistics…"), retrieval: text("正在检索空间资料…", "Retrieving workspace references…"), model: text("正在等待模型响应…", "Waiting for the model…"), tools: text("正在执行数据工具…", "Running data tools…"), saving: text("正在保存分析记录…", "Saving analysis…") };
  if (datasets.issue != null) return <StatusPage code={datasets.issue} retry={datasets.refresh}/>;
  return <WorkspaceShell production active="/analysis" title="" subtitle="">
    <div className="analysis-layout">
      <section className="panel panel-pad" aria-busy={busy}>
        <h2 className="page-heading">{text("让 Agent 分析你的真实数据", "Ask the Agent about your data")}</h2>
        <DatasetSelect datasets={ready} value={datasetId} onChange={id => { setDatasetId(id); setAdditional([]); setFollowUp(false); }} disabled={datasets.loading || busy || followUp}/>
        {datasetId && datasets.data?.source !== "demo" && ready.length > 1 && <details className={styles.picker}>
          <summary>{text("联合分析 · 添加对照数据集", "Joint analysis · Add comparison datasets")} ({additional.length}/3)</summary>
          <p>{text("输入共有数值列名，按各表分别统计。可指定年月并询问同比、环比、预测和异常线索。", "Name shared numeric fields. Compare separate totals or ask for YoY, MoM, a forecast or outliers for a given month.")}</p>
          <div className={styles.selection}>{ready.filter(item => item.id !== datasetId).map(item => <label key={item.id}>
            <input type="checkbox" checked={additional.includes(item.id)} disabled={busy || followUp || (additional.length >= 3 && !additional.includes(item.id))}
              onChange={event => setAdditional(event.target.checked ? [...additional, item.id] : additional.filter(id => id !== item.id))}/>
            {item.name} · {text(`${item.rowCount} 行`, `${item.rowCount} rows`)}
          </label>)}</div>
        </details>}
        {answer?.id && <div className={styles.controls}>
          {followUp ? <><span>{text("接续问题", "Following up on")} · {answer.prompt}</span><button className="language-button" disabled={busy} onClick={() => setFollowUp(false)}>{text("退出追问", "End follow-up")}</button></> :
            <button className="language-button" disabled={busy} onClick={beginFollowUp}>{text("追问当前分析", "Follow up on this analysis")}</button>}
        </div>}
        {!datasets.loading && datasetId && !valid && <p role="alert">{text("所选数据集不可用，请重新选择。", "Selected data unavailable. Select again.")}</p>}
        <Notice error={failure || datasets.error} loading={datasets.loading}/>
        <form className="analysis-input-wrap" onSubmit={(event) => { event.preventDefault(); void analyze(); }}>
          <textarea id="analysis-question" aria-label={text("分析问题", "Analysis question")} rows={4} maxLength={2000} value={prompt} placeholder={text("请输入要分析的问题", "Enter an analysis question")} onChange={(event) => setPrompt(event.target.value)}/>
          <button className="send-button" disabled={busy || datasets.loading || !valid || !prompt.trim()}>{followUp ? text("发送追问", "Ask follow-up") : text("开始分析", "Analyze")}</button>
        </form>
        {canStop && !cancelled && stage !== "saving" && <button className="language-button analysis-stop" type="button" onClick={() => { setCancelled(true); inFlight.current?.abort(); }}>{text("停止分析", "Stop analysis")}</button>}
        <p className="page-muted" role="status">{cancelled ? text("已停止等待分析。问题和数据集已保留。", "Analysis stopped. The question and dataset are retained.") : busy ? stage ? stageLabel[stage] : text("正在读取数据或等待分析结果…", "Reading data or awaiting the analysis…") : ""}</p>
      </section>
      <aside className="panel panel-pad analysis-history">
        <h3>{text("已保存的分析", "Saved analyses")}</h3>
        <Notice error={history.error} loading={history.loading}/>
        {history.data && history.data.analyses.length > 0 && <div className="analysis-history-list">
          {history.data.analyses.map((item) => <div className={"analysis-history-row" + (answer?.id === item.id ? " active" : "")} key={item.id}>
            <button className="report-list-item analysis-history-item" disabled={busy} onClick={() => void openAnalysis(item.id)}>
              <strong>{item.prompt}</strong><small className="page-muted">{item.dataset.name}</small>
            </button>
            {history.data?.canEdit && <button type="button" className="analysis-history-delete" disabled={busy} aria-label={text("删除分析 ", "Delete analysis ") + item.prompt} title={text("删除这条分析", "Delete this analysis")} onClick={() => removeAnalysis(item)}>×</button>}
          </div>)}
        </div>}
        {history.data && !history.data.analyses.length && <p className="page-muted">{text("分析会自动保存到这里。", "Saved analyses appear here.")}</p>}
      </aside>
    </div>
    {confirmation}
    {answer && result && <article key={answer.id ?? answer.prompt} className="analysis-result analysis-result-wide">
      <div className="result-header"><h3>{answer.prompt}</h3><span className="status-badge ready">{result.mode === "computed"
        ? text("服务端统计", "Server-calculated") : result.mode === "demo" ? text("模拟演示数据", "Simulated data") : result.mode === "live" ? text("实时模型", "Live model") : text("历史结果", "Saved result")}{result.mode === "live" && result.model ? " · " + result.model : ""}</span></div>
      <Link className="language-button analysis-source-link" href={sourcePath}><span>{text("数据来源", "Data source")} · {answer.dataset.name}</span></Link>
      {result.partial && <p className="notice-card">{text("模型未完成说明，已保留服务端计算与证据。", "The model did not finish. Calculated results and their evidence are available below.")}</p>}
      {!result.guarded && result.mode === "live" && <p className="notice-card">{text("这份历史分析生成于数值校验上线之前，建议重新分析以核验正文中的数字。", "This saved analysis predates figure validation. Run it again to verify figures mentioned in the summary.")}</p>}
      <div className="markdown-preview"><ReactMarkdown remarkPlugins={[remarkGfm]} allowedElements={["p", "strong", "em", "ul", "ol", "li", "blockquote", "code", "pre", "h1", "h2", "h3", "h4", "table", "thead", "tbody", "tr", "td", "th", "hr", "br"]} unwrapDisallowed>{result.answer}</ReactMarkdown></div>
      {result.parentAnalysisId && <Link href={`/analysis?analysis=${encodeURIComponent(result.parentAnalysisId)}`} onClick={event => { event.preventDefault(); if (!busy) void openAnalysis(result.parentAnalysisId!); }} className="language-button">{text("查看上一问", "Previous question")}</Link>}
      {result.comparisons?.map(comparison => <ComparisonEvidence key={comparison.metric} comparison={comparison} versions={result.sourceVersions}/>)}
      {period && <section className="section-stack" aria-label={text("已核验统计", "Verified statistics")}>
        <h4>{text("已核验统计", "Verified statistics")}</h4>
        <p>{period.metric ? text("月合计 = 该月有效数值之和", "Monthly total = sum of valid values in the month") : text("月记录数 = 当月数据行数", "Monthly count = rows dated within the month")}{result.periodsRechecked && text(" · 已逐行复核", " · Rechecked against rows")}</p>
        <p className="page-muted">{period.column} · {period.firstMonth ?? "—"} – {period.lastMonth ?? "—"}{period.excludedRows ? ` · ${text("无可用月份的行数", "Rows without a usable month")} ${period.excludedRows}` : ""}</p>
        {period.missingMonths.length > 0 && <p className="notice-card">{text("缺少以下月份的记录", "Periods without records")} · {period.missingMonths.join(", ")}</p>}
        {period.periods.map((item) => <div className="trace-item" key={item.month}>
          <p><strong>{item.month}</strong> · {period.metric ? `${period.metric} ${text("合计", "total")} ${item.total ?? "—"}` : `${item.rowCount} ${text("行", "rows")}`}</p>
          <EvidenceRows rows={item.rowNumbers} path={sourcePath} expected={period.metric ? item.numericCount ?? item.rowCount : item.rowCount}/>
          <small className="page-muted">{period.metric && item.rowEvidenceVerified ? text(`有效数值 ${item.numericCount ?? 0} / 月内记录 ${item.rowCount}`, `${item.numericCount ?? 0} valid values / ${item.rowCount} records in the month`) : text(`月内记录 ${item.rowCount}`, `${item.rowCount} records in the month`)}</small>
        </div>)}
      </section>}
      {!!result.verifiedFigures?.length && <section className="section-stack">
        <h4>{text("工具计算与来源行", "Tool calculations and source rows")}</h4>
        {result.verifiedFigures.some((figure) => figure.kind === "ratio") && <p className="page-muted">{text("比率使用舍入前的合计值计算，分子和分母最多显示两位小数。", "Ratios use totals before rounding. Numerators and denominators display up to two decimal places.")}</p>}
        {result.verifiedFigures.map((figure, index) => <div className="trace-item" key={index}>
          <p><strong>{figure.fields.join(" / ")}{figure.group && ` · ${figure.group}`}</strong><br/>{figure.kind === "aggregate" ? text(`合计 ${figure.values[0]} · 平均 ${figure.values[1]} · 最小 ${figure.values[2]} · 最大 ${figure.values[3]}`, `Total ${figure.values[0]} · Average ${figure.values[1]} · Min ${figure.values[2]} · Max ${figure.values[3]}`) : text(`比率 ${figure.values[0]}% · 分子 ${figure.values[1]} · 分母 ${figure.values[2]}`, `Ratio ${figure.values[0]}% · Numerator ${figure.values[1]} · Denominator ${figure.values[2]}`)} · {text(`${figure.count} 条有效行`, `${figure.count} contributing rows`)}</p>
          <small>{figure.kind === "aggregate" ? text("合计 = Σ有效值，平均 = 合计 / 有效行数", "Total = Σ valid values, mean = total / valid row count") : text("比率 = Σ分子 / Σ分母 × 100%，剔除缺值及分母为零的行", "Ratio = Σ numerator / Σ denominator × 100%, excluding missing pairs and zero denominators")}{figure.rechecked && text(" · 已逐行复核", " · Rechecked against rows")}</small>
          <EvidenceRows rows={figure.rowNumbers} path={sourcePath} expected={figure.count}/>
        </div>)}
      </section>}
      <div className="analysis-columns">
        <div><h4>{text("实际执行的工具", "Executed tools")}</h4>{result.tools.map((tool, index) => <div className="trace-item" key={index}>{tool}</div>)}</div>
        <div><h4>{text("行动建议", "Recommended actions")}</h4>{result.actionPlan.map((action, index) => {
          const key = `${answer.id ?? answer.prompt}:${index}`;
          const saved = savedActions.includes(key);
          return <div className="trace-item" key={key}><span>{action}</span><button className="language-button" disabled={saved || Boolean(savingAction)} onClick={() => void saveAction(action, key)}>{saved ? text("已保存", "Saved") : savingAction === key ? text("正在保存…", "Saving…") : text("加入任务", "Save task")}</button></div>;
        })}</div>
      </div>
      {Boolean(result.verifiedAnomalies?.length) && <section className="section-stack" aria-label={text("统计异常候选", "Statistical outlier candidates")}>
        <h4>{text("统计异常候选", "Statistical outlier candidates")}</h4>
        <p className="page-muted">{text("按稳健 z 值筛查，需对照原始记录核验。最多显示 30 条。", "Screened by robust z-score. Verify against source records. Up to 30 candidates are shown.")}</p>
        {result.verifiedAnomalies?.map((item) => <div className="trace-item" key={JSON.stringify([item.column, item.rowNumber])}>
          <span>{item.column} = {item.value} · z = {item.zScore} · |z| ≥ {item.threshold}</span>
          <Link className="language-button" href={dataRowLink(sourcePath,item.rowNumber)}>{text(`第 ${item.rowNumber} 行`, `Row ${item.rowNumber}`)}</Link>
        </div>)}
      </section>}
      {Boolean(result.knowledge?.length) && <section className="knowledge-panel"><h4>{text("检索到的参考资料", "Retrieved references")}</h4>{result.knowledge?.map((reference, index) => <details className="evidence-strip" key={index}>
        <summary>{reference.title}{reference.version ? ` · v${reference.version}` : ` · ${text("运营手册", "Playbook")}`}</summary><p className="reference-text">{reference.content}</p>
      </details>)}</section>}
      {result.evidence.length > 0 && <details className="evidence-strip"><summary>{text("查看工具输出", "View tool outputs")}</summary><pre className="source-text">{result.evidence.join("\n\n")}</pre></details>}
      <div className="report-downloads">
        {answer.id && !followUp && <button type="button" className="language-button" disabled={busy} onClick={beginFollowUp}>{text("继续追问", "Ask a follow-up")}</button>}
        <Link href={`/canvas?${canvasQuery}`} className="language-button">{text("创建图表", "Create chart")}</Link>
        <Link href={`/reports?${reportQuery}`} className="language-button">{answer.id ? text("从此分析生成报告", "Create report from analysis") : text("生成报告", "Generate report")}</Link>
      </div>
    </article>}
    <details className="knowledge-panel"><summary>{text("管理空间资料", "Manage workspace references")}</summary><KnowledgeReferences/></details>
  </WorkspaceShell>;
}
