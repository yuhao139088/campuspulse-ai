"use client";
import { useEffect, useState, useCallback, useId, useRef } from "react";
import { ClipboardCheck, X } from "lucide-react";
import { RoundedSelect } from "@/components/rounded-select";
import { useAppLocale } from "@/lib/locale";
import { issueCode, type Issue } from "@/lib/page-issues";
import { offlineModerationTitle } from "@/lib/security/moderation-notice";

export function useText() { const [locale] = useAppLocale(); return { locale, text: (zh: string, en: string) => locale === "zh" ? zh : en }; }
class RequestFailure extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function request<T>(url: string, method = "GET", data?: unknown): Promise<T> {
  const response = await fetch(url, { method, cache: "no-store", ...(data instanceof FormData ? { body: data } : data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }) });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new RequestFailure(response.status, typeof body?.error === "string" ? body.error : "Request failed");
  }
  return await response.json() as T;
}
export function useResource<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [issue, setIssue] = useState<Issue | null>(null);
  const [dataUrl, setDataUrl] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    setIssue(null);
    if (!url) { setData(null); setError(""); setLoading(false); return; }
    setLoading(true); setError("");
    try {
      const result = await request<T>(url);
      if (generation.current === current) { setData(result); setDataUrl(url); }
    } catch (failure) {
      if (generation.current === current) {
        setError(failure instanceof Error ? failure.message : "Request failed");
        setIssue(failure instanceof RequestFailure ? issueCode(failure.status) : failure instanceof TypeError ? 0 : 500);
      }
    } finally { if (generation.current === current) setLoading(false); }
  }, [url]);
  useEffect(() => {
    const operations = generation;
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => { window.clearTimeout(timer); operations.current++; };
  }, [refresh]);
  return { data, url: dataUrl, error, loading, refresh, setData, issue: data === null ? issue : null };
}
function ModerationStatus({ id }: { id: string }) {
  const { text } = useText();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function check() {
    setBusy(true);
    try {
      const { status, decisionNote } = await request<{ decisionNote?: string; status: "PENDING" | "APPROVED" | "REJECTED" }>(`/api/moderation/status?id=${encodeURIComponent(id)}`);
      setStatus({ PENDING: text("管理员尚未复核。", "Awaiting administrator review."), APPROVED: text("审核已通过，请重试原操作。", "Approved. Retry the original operation."), REJECTED: text("审核未通过，请修改后重试。", "Rejected. Revise the content before retrying.") }[status] + (decisionNote ? " · " + decisionNote : ""));
    } catch { setStatus(text("暂时无法查询该编号。", "Could not check this case.")); }
    finally { setBusy(false); }
  }
  return <div className="moderation-notice-actions"><button className="language-button" type="button" onClick={() => void check()} disabled={busy}>{text("查询审核状态", "Check review status")}</button><span role="status">{status}</span></div>;
}

function OfflineModerationNotice({ id, message }: { id: string; message: string }) {
  const { text } = useText();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const title = text("已转人工复核", "Sent for manual review");
  useEffect(() => {
    const element = dialog.current;
    // A batch import can submit several cases. Open one automatically and leave each case accessible inline.
    if (!element || document.querySelector(".moderation-dialog[open]")) return;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);

  return <div className="auth-error">
    <div role="alert">{message}</div>
    <div className="moderation-notice-actions"><button className="language-button" type="button" onClick={() => dialog.current?.showModal()}>{text("查看审核详情", "View review details")}</button></div>
    <dialog ref={dialog} className="factor-dialog action-dialog moderation-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}>
      <div className="factor-dialog-heading">
        <span className="factor-symbol"><ClipboardCheck size={22} aria-hidden="true"/></span>
        <button className="icon-button" type="button" aria-label={text("关闭审核提示", "Close review notice")} onClick={() => dialog.current?.close()}><X size={18} aria-hidden="true"/></button>
      </div>
      <h2 id={titleId}>{title}</h2>
      <div id={descriptionId}><p>{text("联网审核暂不可用，内容已提交给管理员。审核通过后，请重试原操作。", "Online moderation is temporarily unavailable. An administrator will review this submission. Retry the original operation after approval.")}</p><strong className="action-dialog-subject">{text("审核编号", "Case number")} · {id}</strong></div>
      <ModerationStatus id={id}/>
      <div className="action-dialog-buttons"><button className="send-button" type="button" onClick={() => dialog.current?.close()}>{text("知道了", "Got it")}</button></div>
    </dialog>
  </div>;
}

export function Notice({ error, loading }: { error?: string; loading?: boolean }) {
  const { text, locale } = useText();
  const id = error?.match(/\bCP-[0-9A-F]{18}\b/)?.[0];
  const message = id && error ? (locale === "zh" ? error.split(" / ").at(-1) + " · " + id : error.split(" / ")[0]) : error;
  if (id && message && error?.replace(/^Error: /, "").startsWith(offlineModerationTitle + " · ")) return <OfflineModerationNotice key={id} id={id} message={message}/>;
  return message ? <div className="auth-error"><div role="alert">{message}</div>{id && <ModerationStatus key={id} id={id}/>}</div> : loading ? <div className="notice-card">{text("正在加载…", "Loading…")}</div> : null;
}
export type Dataset = { id: string; name: string; description?: string; rowCount: number; columnCount: number; healthScore: number | null; sourceType: string; status: string; updatedAt: string; evidence?: { kind: string; content: { rows?: Record<string, unknown>[]; columns?: string[]; sourceSheet?: string; dictionary?: { field: string; meaning: string; type: string }[]; ocr?: { text: string; method: string; model: string }; profile?: { missingCells: number; numericColumns: string[] }; duplicates?: number } }[] };
export function DatasetSelect({ datasets, value, onChange, disabled = false }: { datasets: Dataset[]; value: string; onChange: (value: string) => void; disabled?: boolean }) { const { text } = useText(); return <RoundedSelect className="auth-input" aria-label={text("选择数据集", "Select dataset")} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}><option value="">{text("选择数据集", "Select dataset")}</option>{datasets.filter((item) => item.status !== "PROCESSING").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</RoundedSelect>; }
