"use client";
import { useEffect, useState, useCallback, useRef } from "react";
import { RoundedSelect } from "@/components/rounded-select";
import { useAppLocale } from "@/lib/locale";

export function useText() { const [locale] = useAppLocale(); return { locale, text: (zh: string, en: string) => locale === "zh" ? zh : en }; }
export async function request<T>(url: string, method = "GET", data?: unknown): Promise<T> {
  const response = await fetch(url, { method, cache: "no-store", ...(data instanceof FormData ? { body: data } : data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }) });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "Request failed");
  return body as T;
}
export function useResource<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    if (!url) { setData(null); setError(""); setLoading(false); return; }
    setLoading(true); setError("");
    try {
      const result = await request<T>(url);
      if (generation.current === current) setData(result);
    } catch (failure) {
      if (generation.current === current) setError(failure instanceof Error ? failure.message : "Request failed");
    } finally { if (generation.current === current) setLoading(false); }
  }, [url]);
  useEffect(() => {
    const operations = generation;
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => { window.clearTimeout(timer); operations.current++; };
  }, [refresh]);
  return { data, error, loading, refresh, setData };
}
function ModerationStatus({ id }: { id: string }) {
  const { text } = useText();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function check() {
    setBusy(true);
    try {
      const { status } = await request<{ status: "PENDING" | "APPROVED" | "REJECTED" }>(`/api/moderation/status?id=${encodeURIComponent(id)}`);
      setStatus({ PENDING: text("管理员尚未复核。", "Awaiting administrator review."), APPROVED: text("审核已通过，请重试原操作。", "Approved. Retry the original operation."), REJECTED: text("审核未通过，请修改后重试。", "Rejected. Revise the content before retrying.") }[status]);
    } catch { setStatus(text("暂时无法查询该编号。", "Could not check this case.")); }
    finally { setBusy(false); }
  }
  return <div className="moderation-notice-actions"><button className="language-button" onClick={() => void check()} disabled={busy}>{text("查询审核状态", "Check review status")}</button><span role="status">{status}</span></div>;
}

export function Notice({ error, loading }: { error?: string; loading?: boolean }) {
  const { text, locale } = useText();
  const id = error?.match(/\bCP-[0-9A-F]{18}\b/)?.[0];
  const message = id && error ? (locale === "zh" ? error.split(" / ").at(-1) + " · " + id : error.split(" / ")[0]) : error;
  return message ? <div className="auth-error"><div role="alert">{message}</div>{id && <ModerationStatus key={id} id={id}/>}</div> : loading ? <div className="notice-card">{text("正在加载…", "Loading…")}</div> : null;
}
export type Dataset = { id: string; name: string; description?: string; rowCount: number; columnCount: number; healthScore: number | null; sourceType: string; status: string; updatedAt: string; evidence?: { kind: string; content: { rows?: Record<string, unknown>[]; columns?: string[]; dictionary?: { field: string; meaning: string; type: string }[]; ocr?: { text: string; method: string; model: string }; profile?: { missingCells: number; numericColumns: string[] }; duplicates?: number } }[] };
export function DatasetSelect({ datasets, value, onChange, disabled = false }: { datasets: Dataset[]; value: string; onChange: (value: string) => void; disabled?: boolean }) { const { text } = useText(); return <RoundedSelect className="auth-input" aria-label={text("选择数据集", "Select dataset")} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}><option value="">{text("选择数据集", "Select dataset")}</option>{datasets.filter((item) => item.status !== "PROCESSING").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</RoundedSelect>; }
