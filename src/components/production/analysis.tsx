"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { WorkspaceShell } from "@/components/workspace-shell";
import { normalizeAnalysisResult, type AnalysisResult } from "@/lib/ai/analysis-result";
import { streamAnalysis, type AnalysisStage } from "@/lib/ai/analysis-progress";
import { Dataset, DatasetSelect, request, useResource, useText, Notice } from "./shared";
import { KnowledgeReferences } from "./knowledge-references";

type AnalysisSummary = { id: string; prompt: string; dataset: { id: string; name: string }; createdAt: string };
type ShownAnalysis = { id?: string; prompt: string; dataset: AnalysisSummary["dataset"]; result: AnalysisResult };

export default function ProductionAnalysis() {
  const { text, locale } = useText();
  const datasets = useResource<{ datasets: Dataset[] }>("/api/datasets");
  const history = useResource<{ analyses: AnalysisSummary[] }>("/api/ai/analyze");
  const [datasetId, setDatasetId] = useState("");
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

  async function analyze() {
    const dataset = datasets.data?.datasets.find((item) => item.id === datasetId);
    const submittedPrompt = prompt.trim();
    if (!submittedPrompt || !dataset || busy) return;
    const operation = ++generation.current;
    const controller = new AbortController();
    inFlight.current = controller;
    setCanStop(true);
    setBusy(true);
    setCancelled(false);
    setFailure("");
    try {
      const payload = await streamAnalysis<{ id?: string; datasetId?: string }>({ datasetId: dataset.id, prompt: submittedPrompt, locale }, (progress) => {
        if (generation.current === operation) setStage(progress);
      }, controller.signal);
      if (generation.current !== operation) return;
      if (payload.datasetId && payload.datasetId !== dataset.id) throw new Error(text("分析结果的数据来源不一致。", "The result references a different dataset."));
      setAnswer({ id: payload.id, prompt: submittedPrompt, dataset, result: normalizeAnalysisResult(payload) });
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
  const sourcePath = answer ? `/datasets/${encodeURIComponent(answer.dataset.id)}` : "";
  const reportQuery = answer ? new URLSearchParams({ dataset: answer.dataset.id, ...(answer.id ? { analysis: answer.id } : {}) }) : null;
  const canvasQuery = answer ? new URLSearchParams({ dataset: answer.dataset.id, ...(period?.metric ? { category: period.column, metric: period.metric } : {}) }) : null;
  const stageLabel = { loading: text("正在读取数据集…", "Loading dataset…"), statistics: text("正在检查字段与计算统计…", "Checking fields and computing statistics…"), retrieval: text("正在检索空间资料…", "Retrieving workspace references…"), model: text("正在等待模型响应…", "Waiting for the model…"), tools: text("正在执行数据工具…", "Running data tools…"), saving: text("正在保存分析记录…", "Saving analysis…") };
  return <WorkspaceShell production active="/analysis" title="" subtitle="">
    <div className="analysis-layout">
      <section className="panel panel-pad" aria-busy={busy}>
        <h2 className="page-heading">{text("让 Agent 分析你的真实数据", "Ask the Agent about your data")}</h2>
        <DatasetSelect datasets={datasets.data?.datasets ?? []} value={datasetId} onChange={setDatasetId} disabled={datasets.loading || busy}/>
        <Notice error={failure || datasets.error} loading={datasets.loading}/>
        <form className="analysis-input-wrap" onSubmit={(event) => { event.preventDefault(); void analyze(); }}>
          <textarea aria-label={text("分析问题", "Analysis question")} rows={4} maxLength={2000} value={prompt} placeholder={text("请输入要分析的问题", "Enter an analysis question")} onChange={(event) => setPrompt(event.target.value)}/>
          <button className="send-button" disabled={busy || datasets.loading || !datasetId || !prompt.trim()}>{text("开始分析", "Analyze")}</button>
        </form>
        {canStop && !cancelled && stage !== "saving" && <button className="language-button analysis-stop" type="button" onClick={() => { setCancelled(true); inFlight.current?.abort(); }}>{text("停止分析", "Stop analysis")}</button>}
        <p className="page-muted" role="status">{cancelled ? text("已停止等待分析。问题和数据集已保留。", "Analysis stopped. The question and dataset are retained.") : busy ? stage ? stageLabel[stage] : text("正在读取数据或等待分析结果…", "Reading data or awaiting the analysis…") : ""}</p>
      </section>
      <aside className="panel panel-pad">
        <h3>{text("已保存的分析", "Saved analyses")}</h3>
        <Notice error={history.error} loading={history.loading}/>
        {history.data?.analyses.map((item) => <button className="report-list-item analysis-history-item" key={item.id} disabled={busy} onClick={() => void openAnalysis(item.id)}>
          <strong>{item.prompt}</strong><small className="page-muted">{item.dataset.name}</small>
        </button>)}
        {history.data && !history.data.analyses.length && <p className="page-muted">{text("分析会自动保存到这里。", "Saved analyses appear here.")}</p>}
      </aside>
    </div>
    {answer && result && <article className="analysis-result analysis-result-wide">
      <div className="result-header"><h3>{answer.prompt}</h3><span className="status-badge ready">{result.mode === "computed"
        ? text("服务端统计", "Server-calculated") : result.mode === "demo" ? text("模拟演示数据", "Simulated data") : result.mode === "live" ? text("实时模型", "Live model") : text("历史结果", "Saved result")}{result.mode === "live" && result.model ? " · " + result.model : ""}</span></div>
      <Link className="language-button analysis-source-link" href={sourcePath}><span>{text("数据来源", "Data source")} · {answer.dataset.name}</span></Link>
      <div className="markdown-preview"><ReactMarkdown remarkPlugins={[remarkGfm]} allowedElements={["p", "strong", "em", "ul", "ol", "li", "blockquote", "code", "pre", "h1", "h2", "h3", "h4", "table", "thead", "tbody", "tr", "td", "th", "hr", "br"]} unwrapDisallowed>{result.answer}</ReactMarkdown></div>
      {period && <section className="section-stack" aria-label={text("已核验统计", "Verified statistics")}>
        <h4>{text("已核验统计", "Verified statistics")}</h4>
        <p className="page-muted">{period.column} · {period.firstMonth ?? "—"} – {period.lastMonth ?? "—"}{period.excludedRows ? ` · ${text("无可用月份的行数", "Rows without a usable month")} ${period.excludedRows}` : ""}</p>
        {period.missingMonths.length > 0 && <p className="notice-card">{text("缺少以下月份的记录", "Periods without records")} · {period.missingMonths.join(", ")}</p>}
        {period.periods.map((item) => <div className="trace-item" key={item.month}>
          <p><strong>{item.month}</strong> · {period.metric ? `${period.metric} ${text("合计", "total")} ${item.total ?? "—"}` : `${item.rowCount} ${text("行", "rows")}`}</p>
          <div className="report-downloads">{item.rowNumbers.slice(0, 10).map((row) => <Link key={row} className="language-button" href={`${sourcePath}?row=${row}#data-preview`}>{text(`第 ${row} 行`, `Row ${row}`)}</Link>)}</div>
          {item.rowCount > 10 && <small className="page-muted">{text(`共 ${item.rowCount} 行。上方显示前 10 个行号。`, `${item.rowCount} records. The first 10 row links are shown above.`)}</small>}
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
          <Link className="language-button" href={`${sourcePath}?row=${item.rowNumber}#data-preview`}>{text(`第 ${item.rowNumber} 行`, `Row ${item.rowNumber}`)}</Link>
        </div>)}
      </section>}
      {Boolean(result.knowledge?.length) && <section className="knowledge-panel"><h4>{text("检索到的参考资料", "Retrieved references")}</h4>{result.knowledge?.map((reference, index) => <details className="evidence-strip" key={index}>
        <summary>{reference.title}{reference.version ? ` · v${reference.version}` : ` · ${text("运营手册", "Playbook")}`}</summary><p className="reference-text">{reference.content}</p>
      </details>)}</section>}
      {result.evidence.length > 0 && <details className="evidence-strip"><summary>{text("查看工具输出", "View tool outputs")}</summary><pre className="source-text">{result.evidence.join("\n\n")}</pre></details>}
      <div className="report-downloads"><Link href={`/canvas?${canvasQuery}`} className="language-button">{text("创建图表", "Create chart")}</Link><Link href={`/reports?${reportQuery}`} className="language-button">{answer.id ? text("从此分析生成报告", "Create report from analysis") : text("生成报告", "Generate report")}</Link></div>
    </article>}
    <details className="knowledge-panel"><summary>{text("管理空间资料", "Manage workspace references")}</summary><KnowledgeReferences/></details>
  </WorkspaceShell>;
}
