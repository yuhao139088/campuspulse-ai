"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Download, ExternalLink, FileText, ImageIcon, X } from "lucide-react";
import { RoundedSelect } from "@/components/rounded-select";
import { useActionDialog } from "@/components/action-dialog";
import { Notice, request, useResource, useText } from "./shared";

type Status = "PENDING" | "APPROVED" | "REJECTED";
type Entry = { id: string; stage: string; source: string; status: Status; spaceId: string; userId: string; createdAt: string; reviewerId: string | null; reviewedAt: string | null };
type Detail = Entry & {
  decisionNote?: string; submitterName?: string; workspaceName?: string; reviewerName?: string;
  content: { type: "text"; text: string } | { type: "image" };
  attachment: { name: string; available: boolean } | null;
};
const statusClass = { PENDING: "processing", APPROVED: "ready", REJECTED: "error" };

export function ModerationQueue() {
  const { text, locale } = useText();
  const { ask, confirmation } = useActionDialog();
  const [status, setStatus] = useState<Status>("PENDING");
  const [page, setPage] = useState(1);
  const [stage, setStage] = useState("");
  const [source, setSource] = useState("");
  const [note, setNote] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [previewFailed, setPreviewFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const selectedId = selected?.id;
  useEffect(() => { if (selectedId) heading.current?.focus(); }, [selectedId]);
  const endpoint = "/api/platform/moderation";
  const url = endpoint + "?" + new URLSearchParams({ status, page: String(page), stage, source });
  const queue = useResource<{ entries: Entry[]; total: number; pages: number; page: number }>(url);
  const list = queue.url === url ? queue.data : null;
  function resetFilters() { setPage(1); setSelected(null); setNotice(""); setFailure(""); }
  const labels = { PENDING: text("待审核", "Pending"), APPROVED: text("已通过", "Approved"), REJECTED: text("已拒绝", "Rejected") };
  const sources: Record<string, string> = {
    ai: text("站点 AI", "Site AI"), gateway: text("第三方网关", "External gateway"),
    ai_unavailable: text("站点 AI 不可用", "Site AI unavailable"), gateway_unavailable: text("第三方网关不可用", "External gateway unavailable"),
  };
  const stages: Record<string, string> = {
    analysis_input: text("分析问题", "Analysis question"), analysis_output: text("分析结果", "Analysis result"),
    report_input: text("报告生成要求", "Report request"), report_output: text("生成的报告", "Generated report"), report_edit: text("报告编辑", "Report edit"),
    task_create: text("行动任务", "Action task"), task_completion: text("任务完成说明", "Task completion note"), reference_write: text("空间知识资料", "Workspace reference"),
    report_schedule: text("定时配置", "Report schedule"), report_schedule_output: text("定时报告", "Scheduled report"),
    report_export: text("报告导出", "Report export"), report_share: text("报告分享", "Report sharing"),
    dataset_edit: text("数据修订", "Dataset edit"), image_upload: text("上传原图", "Image upload"), image_extraction: text("图片识别结果", "Extracted image text"), image_correction: text("图片数据校对", "Image data correction"),
  };
  const formatDate = (value: string) => new Date(value).toLocaleString(locale === "zh" ? "zh-CN" : "en", { dateStyle: "medium", timeStyle: "short" });
  const filePath = selected ? `${endpoint}?id=${encodeURIComponent(selected.id)}&file=` : "";

  async function lookup(id: string) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBusy(true); setNote(""); setFailure(""); setNotice(""); setPreviewFailed(false); setSelected(null);
    try { const { entry } = await request<{ entry: Detail }>(endpoint + "?id=" + encodeURIComponent(id.trim())); setSelected(entry); }
    catch (error) { setFailure(error instanceof Error ? error.message : text("查询失败", "Lookup failed")); }
    finally { setBusy(false); }
  }

  function decide(value: "APPROVED" | "REJECTED") {
    if (!selected || busy) return;
    const entry = selected;
    ask({
      title: text("确认审核结果", "Confirm review decision"), subject: entry.id + " · " + labels[value], danger: value === "REJECTED",
      description: text("确认后将记录本次裁决，提交者可以查询结果。", "The decision will be recorded and visible to the submitter."),
      button: text("保存裁决", "Save decision"),
      run: async () => {
        const result = await request<{ reviewedAt: string; reviewerName: string }>(endpoint, "PATCH", { id: entry.id, status: value, ...(note.trim() ? { decisionNote: note.trim() } : {}) });
        setSelected({ ...entry, status: value, decisionNote: note.trim(), reviewedAt: result.reviewedAt, reviewerName: result.reviewerName });
        setNotice(text("复核结果已保存", "Review decision saved"));
        await queue.refresh();
      },
    });
  }

  return <section className="system-config-card">
    <div className="system-section-heading"><h3>{text("人工复核", "Manual review")}</h3><p>{text("按编号查询，或按环节和来源筛选。待审记录按提交时间从早到晚排列。", "Search by case number or filter by stage and source. Pending cases appear oldest first.")}</p></div>
    <form className="moderation-search" onSubmit={(event) => { event.preventDefault(); void lookup(search); }}>
      <label className="system-field"><span>{text("审核编号", "Case number")}</span><input className="auth-input" value={search} maxLength={21} placeholder="CP-…" onChange={(event) => setSearch(event.target.value)}/></label>
      <button className="language-button" disabled={busy || !/^CP-[0-9A-F]{18}$/i.test(search.trim())}>{text("按编号查询", "Find case")}</button>
    </form>
    <Notice error={failure || queue.error} loading={busy || queue.loading}/>
    <div className="moderation-toolbar">
      <RoundedSelect className="auth-input" aria-label={text("筛选审核状态", "Filter review status")} disabled={busy} value={status} onChange={(event) => { resetFilters(); setStatus(event.target.value as Status); }}>
        {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </RoundedSelect>
      <RoundedSelect className="auth-input" aria-label={text("筛选环节","Filter by stage")} disabled={busy} value={stage} onChange={e => {resetFilters(); setStage(e.target.value);}}>
        <option value="">{text("全部环节","All stages")}</option>
        {Object.entries(stages).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </RoundedSelect>
      <RoundedSelect className="auth-input" aria-label={text("筛选来源","Filter by source")} disabled={busy} value={source} onChange={e => {resetFilters(); setSource(e.target.value);}}>
        <option value="">{text("全部来源","All sources")}</option>
        {Object.entries(sources).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </RoundedSelect>
      <button className="language-button" disabled={queue.loading || busy} onClick={() => void queue.refresh()}>{text("刷新队列", "Refresh queue")}</button>
    </div>
    {list && list.total > 0 && <div className="moderation-material-actions">
      <span className="page-muted" role="status">{text("共 " + list.total + " 条", list.total + " cases")} · {list.page} / {list.pages}</span>
      <button className="language-button" disabled={busy || queue.loading || list.page <= 1} onClick={() => {setSelected(null); setPage(list.page - 1);}}>{text("上一页","Previous")}</button>
      <button className="language-button" disabled={busy || queue.loading || list.page >= list.pages} onClick={() => {setSelected(null); setPage(list.page + 1);}}>{text("下一页","Next")}</button>
    </div>}
    {!queue.loading && list?.entries.length === 0 && <p className="page-muted">{text("没有符合条件的审核记录。", "No matching cases.")}</p>}
    <div className="moderation-workbench">
      {list?.entries.length ? <ul className="moderation-cases" aria-label={text("审核记录", "Review cases")}>{list.entries.map((entry) => <li key={entry.id}>
        <button type="button" className="moderation-case" aria-current={selectedId === entry.id ? "true" : undefined} disabled={busy} onClick={() => void lookup(entry.id)}>
          <span><strong>{entry.id}</strong><small>{stages[entry.stage] ?? entry.stage} · {sources[entry.source] ?? entry.source}</small><small>{formatDate(entry.createdAt)}</small></span><ArrowRight size={16} aria-hidden="true"/>
        </button>
      </li>)}</ul> : null}
      {selected && <section className="moderation-detail" aria-labelledby="moderation-detail-title">
        <header className="moderation-detail-heading">
          <div><h4 ref={heading} id="moderation-detail-title" tabIndex={-1}>{text("复核详情", "Review details")}</h4><p>{selected.id}</p></div>
          <span className={`status-badge ${statusClass[selected.status]}`}>{labels[selected.status]}</span>
          <button type="button" className="icon-button" aria-label={text("关闭复核详情", "Close review details")} onClick={() => { setSelected(null); setNotice(""); trigger.current?.focus(); }}><X size={17} aria-hidden="true"/></button>
        </header>
        <dl className="moderation-meta">
          <div><dt>{text("审核环节", "Stage")}</dt><dd>{stages[selected.stage] ?? selected.stage}</dd></div>
          <div><dt>{text("复核来源", "Review source")}</dt><dd>{sources[selected.source] ?? selected.source}</dd></div>
          <div><dt>{text("提交人", "Submitted by")}</dt><dd>{selected.submitterName ?? selected.userId}</dd></div>
          <div><dt>{text("工作空间", "Workspace")}</dt><dd>{selected.workspaceName ?? selected.spaceId}</dd></div>
          <div><dt>{text("提交时间", "Submitted at")}</dt><dd>{formatDate(selected.createdAt)}</dd></div>
          {selected.reviewedAt && <div><dt>{text("复核时间", "Reviewed at")}</dt><dd>{formatDate(selected.reviewedAt)}</dd></div>}
          {(selected.reviewerName || selected.reviewerId) && <div><dt>{text("复核人", "Reviewed by")}</dt><dd>{selected.reviewerName ?? selected.reviewerId}</dd></div>}
        </dl>
        <div className="moderation-materials">
          {selected.content.type === "text" && <section className="moderation-material">
            <div className="moderation-material-heading"><h5><FileText size={16} aria-hidden="true"/>{text("待审文本", "Text submitted for review")}</h5><a className="language-button" href={filePath + "text"}><Download size={15} aria-hidden="true"/>{text("下载文本", "Download text")}</a></div>
            <pre className="moderation-text" tabIndex={0}>{selected.content.text}</pre>
          </section>}
          {selected.attachment && <section className="moderation-material">
            <div className="moderation-material-heading"><h5><ImageIcon size={16} aria-hidden="true"/>{text("原始图片", "Original image")}</h5></div>
            <p className="page-muted">{selected.attachment.name}</p>
            {selected.attachment.available ? <>
              {previewFailed ? <p className="page-muted" role="status">{text("预览加载失败，可打开或下载原图重试。", "Preview could not load. Try opening or downloading the original.")}</p> :
                <picture className="moderation-image"><img key={selected.id} src={filePath + "preview"} alt={text("待复核的原图", "Source image for review")} onError={() => setPreviewFailed(true)}/></picture>}
              <div className="moderation-material-actions"><a className="language-button" href={filePath + "preview"} target="_blank" rel="noreferrer"><ExternalLink size={15} aria-hidden="true"/>{text("打开原图", "Open image")}</a><a className="language-button" href={filePath + "download"}><Download size={15} aria-hidden="true"/>{text("下载原图", "Download image")}</a></div>
            </> : <p className="page-muted">{text("原图已无法读取。", "The source image is unavailable.")}</p>}
          </section>}
          {!selected.attachment && selected.stage.startsWith("image_") && <p className="page-muted">{text("这条记录缺少原始图片。", "This case has no source image.")}</p>}
        </div>
        {selected.status === "PENDING" ? <label className="system-field">
          <span>{text("复核意见（可选，提交人可见）", "Decision note (optional, visible to submitter)")}</span>
          <textarea className="auth-input" rows={3} maxLength={400} value={note} onChange={event => setNote(event.target.value)} />
        </label> : selected.decisionNote && <p className="notice-card">{selected.decisionNote}</p>}
        {notice && <p className="notice-card" role="status">{notice}</p>}
        {selected.status === "PENDING" && <div className="moderation-material-actions">
          <button className="send-button" disabled={busy} onClick={() => decide("APPROVED")}>{text("审核通过", "Approve")}</button>
          <button className="language-button danger-button" disabled={busy} onClick={() => decide("REJECTED")}>{text("拒绝内容", "Reject")}</button>
        </div>}
      </section>}
    </div>
    {confirmation}
  </section>;
}
