"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { standardTemplate, type ReportTemplate } from "@/lib/reports/template";
import { EvidenceBrowser, Schedules, ShareControls, TemplateControls } from "./report-controls";
import css from "./report-controls.module.css";
import { Plus } from "lucide-react";
import { WorkspaceShell } from "@/components/workspace-shell";
import { useActionDialog } from "@/components/action-dialog";
import { useResource, useText, request, Notice, Dataset, DatasetSelect } from "./shared";

type Report = { id: string; title: string; datasetId: string | null; content: { markdown: string; analysisId?: string; template?: ReportTemplate }; updatedAt: string };
type ReportSummary = Pick<Report, "id" | "title" | "datasetId" | "updatedAt">;
type Version = { id: string; number: number; content: { markdown: string } };
type ReportSource = { id: string; prompt: string; dataset: { id: string; name: string } };

export default function ProductionReports() {
  const { text, locale } = useText();
  const { ask, confirmation } = useActionDialog();
  const reports = useResource<{ reports: ReportSummary[]; canWrite: boolean; canManage: boolean }>("/api/reports");
  const datasets = useResource<{ datasets: Dataset[] }>("/api/datasets");
  const [template, setTemplate] = useState(standardTemplate);
  const [masked, setMasked] = useState(false);
  const [selected, setSelected] = useState<Report | null>(null);
  const [source, setSource] = useState<ReportSource | null>(null);
  const [datasetId, setDatasetId] = useState("");
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [markdown, setMarkdown] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [editing, setEditing] = useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  const pending = useRef(0);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const operations = pending;
    const timer = window.setTimeout(async () => {
      const id = query.get("analysis");
      const reportId = query.get("report");
      setDatasetId(query.get("dataset") ?? "");
      if (!id && !reportId) return;
      const operation = ++pending.current;
      setBusy(true);
      try {
        if (reportId && !id) {
          const { report, versions } = await request<{ report: Report; versions: Version[] }>(`/api/reports/${encodeURIComponent(reportId)}`);
          if (pending.current !== operation) return;
          setSelected(report);
          setTemplate(report.content.template ?? standardTemplate);
          setDatasetId(report.datasetId ?? "");
          setTitle(report.title);
          setMarkdown(report.content.markdown);
          setVersions(versions);
          return;
        }
        if (!id) return;
        const { analysis } = await request<{ analysis: ReportSource }>(`/api/ai/analyze?id=${encodeURIComponent(id)}`);
        if (pending.current !== operation) return;
        if (query.get("dataset") && query.get("dataset") !== analysis.dataset.id) throw new Error("Analysis belongs to another dataset / 分析与所选数据集不一致");
        setSource(analysis);
        setDatasetId(analysis.dataset.id);
        setTitle(analysis.prompt.slice(0, 120));
      } catch (problem) {
        if (pending.current === operation) {
          setDatasetId("");
          setFailure(problem instanceof Error ? problem.message : "Analysis unavailable");
        }
      } finally { if (pending.current === operation) setBusy(false); }
    }, 0);
    return () => { window.clearTimeout(timer); operations.current++; };
  }, []);

  function reset() {
    setSelected(null);
    setTemplate(standardTemplate);
    setSource(null);
    setDatasetId("");
    setTitle("");
    setPrompt("");
    setMarkdown("");
    setVersions([]);
    setEditing(false);
    setFailure("");
  }

  async function choose(report: ReportSummary) {
    const detail = await request<{ report: Report; versions: Version[] }>(`/api/reports/${encodeURIComponent(report.id)}`);
    setSelected(detail.report);
    setTemplate(detail.report.content.template ?? standardTemplate);
    setSource(null);
    setDatasetId(detail.report.datasetId ?? "");
    setTitle(detail.report.title);
    setPrompt("");
    setMarkdown(detail.report.content.markdown ?? "");
    setVersions(detail.versions);
    setEditing(false);
  }

  async function perform(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFailure("");
    try { await work(); }
    catch (problem) { setFailure(problem instanceof Error ? problem.message : "Report request failed"); }
    finally { setBusy(false); }
  }

  async function generate(draft = false) {
    if (!title.trim() || (!draft && !datasetId)) return;
    await perform(async () => {
      const { report, version } = await request<{ report: Report; version?: Version }>("/api/reports", "POST", { title, prompt: prompt || title, locale, datasetId: datasetId || undefined, analysisId: source?.id, draft, template });
      setSelected(report);
      setSource(null);
      setTitle(report.title);
      setMarkdown(report.content.markdown);
      setVersions(version ? [version] : []);
      setEditing(false);
      await reports.refresh();
    });
  }

  async function download(format: "markdown" | "docx") {
    if (!markdown) return;
    await perform(async () => {
      const response = await fetch("/api/reports/export", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: masked ? "Report" : title, markdown, format, locale, masked }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? text("导出失败", "Export failed"));
      const data = await response.blob();
      const url = URL.createObjectURL(data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${masked ? "report" : title}.${format === "markdown" ? "md" : format}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  return <WorkspaceShell production active="/reports" title="" subtitle="">
    <div className="reports-layout">
      <aside className="panel panel-pad">
        <div className="section-heading"><h3>{text("我的报告", "My reports")}</h3><button className="icon-button" aria-label={text("新建报告", "New report")} disabled={busy || !reports.data?.canWrite} onClick={reset}><Plus size={18} aria-hidden="true"/></button></div>
        <Notice error={reports.error} loading={reports.loading}/>
        {reports.data?.reports.map((report) => <button className="report-list-item" key={report.id} disabled={busy} onClick={() => void perform(() => choose(report))}>{report.title}</button>)}
      </aside>
      <section className="panel panel-pad" aria-busy={busy}>
        <div className="section-eyebrow">{text("运营报告", "Operations report")}</div>
        {reports.data?.canWrite ? <>
        <label className="auth-label">{text("报告标题", "Report title")}<input className="auth-input" maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)}/></label>
        {source ? <div className="notice-card"><strong>{text("沿用已保存分析", "Use saved analysis")}</strong><p>{source.dataset.name} · {source.prompt}</p><Link href={`/analysis?analysis=${encodeURIComponent(source.id)}`}>{text("查看来源分析", "Open source analysis")}</Link></div> :
          <><DatasetSelect datasets={datasets.data?.datasets ?? []} value={datasetId} onChange={setDatasetId} disabled={busy || datasets.loading}/>
          <label className="auth-label">{text("生成要求", "Report brief")}<textarea className="auth-input" rows={3} maxLength={2000} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder={text("指定月报、预算分析、数据质量或活动复盘", "Specify an operations, budget, quality or event review report")}/></label></>}
        <TemplateControls value={template} update={setTemplate}/>
        {reports.data?.canManage && <Schedules key={datasetId} datasetId={datasetId} title={title} template={template} perform={perform} busy={busy}/>}
        <div className="report-downloads">
          <button className="send-button" disabled={busy || !title.trim() || !datasetId} onClick={() => void generate()}>{busy ? text("处理中…", "Working…") : source ? text("从分析生成报告", "Build report from analysis") : text("生成 AI 报告", "Generate AI report")}</button>
          {!source && <button className="language-button" disabled={busy || !title.trim()} onClick={() => void generate(true)}>{text("保存新草稿", "Save new draft")}</button>}
        </div>
        </> : <h2>{selected?.title}</h2>}
        <Notice error={failure || datasets.error}/>
        {selected?.content.analysisId && <Link className="language-button" href={`/analysis?analysis=${encodeURIComponent(selected.content.analysisId)}`}>{text("查看来源分析", "Open source analysis")}</Link>}
        {selected?.datasetId && <EvidenceBrowser key={selected.id} id={selected.id}/>}
        {selected && reports.data?.canManage && <ShareControls key={selected.id + selected.updatedAt} id={selected.id} busy={busy} perform={perform} dirty={selected.content.markdown !== markdown || selected.title !== title}/>}
        {selected && reports.data?.canWrite && <div className="report-downloads">
          <button className="language-button" disabled={busy} onClick={() => setEditing(!editing)}>{editing ? text("预览", "Preview") : text("编辑", "Edit")}</button>
          <button className="language-button" disabled={busy || !title.trim()} onClick={() => void perform(async () => {
            const { report } = await request<{ report: Report }>(`/api/reports/${encodeURIComponent(selected.id)}`, "PUT", { title, markdown });
            await choose(report);
            await reports.refresh();
          })}>{text("保存版本", "Save version")}</button>
        </div>}
        {editing ? <textarea aria-label={text("报告正文", "Report content")} className="report-edit-text" maxLength={200000} rows={20} value={markdown} onChange={(event) => setMarkdown(event.target.value)}/> : markdown &&
          <div className="markdown-preview prose-report"><ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={["img"]} components={{
            a: ({ href, children }) => href && /^\/(?:analysis\?analysis=|datasets\/)/.test(href) ? <Link prefetch={false} href={href}>{children}</Link> : <span>{children}</span>,
            table: ({ children }) => <div className="data-table-wrap"><table>{children}</table></div>,
          }}>{markdown}</ReactMarkdown></div>}
        {markdown && <div className={css.row}><label><input type="checkbox" checked={masked} onChange={e => setMasked(e.target.checked)}/>{text("下载时遮盖常见标识并移除来源链接", "Mask common identifiers and remove source links in downloads")}</label></div>}
        {markdown && <div className="report-downloads">
          <button className="language-button" disabled={busy} onClick={() => void download("markdown")}>{text("下载 Markdown", "Download Markdown")}</button>
          <button className="language-button" disabled={busy} onClick={() => void download("docx")}>{text("下载 DOCX", "Download DOCX")}</button>
          <button className="language-button" disabled={editing || masked} onClick={() => window.print()}>{text("打印 / PDF", "Print / PDF")}</button>
        </div>}
        {versions.length > 0 && <details className="report-history"><summary>{text("历史版本", "Version history")}</summary>{versions.map((version) => <button className="language-button" key={version.id} disabled={busy} onClick={() => { setMarkdown(version.content.markdown); setEditing(false); }}>{text("版本 ", "Version ") + version.number}</button>)}</details>}
        {selected && reports.data?.canWrite && <button className="language-button danger-button report-delete" disabled={busy} onClick={() => ask({
          title: text("删除报告", "Delete report"), subject: selected.title, danger: true,
          description: text("报告与全部历史版本将被删除。", "The report and all saved versions will be deleted."),
          button: text("确认删除", "Delete report"),
          run: async () => {
            await request(`/api/reports/${encodeURIComponent(selected.id)}`, "DELETE");
            reset();
            await reports.refresh();
          },
        })}>{text("删除报告", "Delete report")}</button>}
      </section>
    </div>
    {confirmation}
  </WorkspaceShell>;
}
