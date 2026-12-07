"use client";
import { useState } from "react";
import { RoundedSelect } from "@/components/rounded-select";
import { useActionDialog } from "@/components/action-dialog";
import { Notice, request, useResource, useText } from "./shared";

type Status = "PENDING" | "APPROVED" | "REJECTED";
type Entry = { id: string; stage: string; source: string; status: Status; spaceId: string; userId: string; createdAt: string; reviewerId: string | null; reviewedAt: string | null };
type Detail = Entry & { content: { type: "text"; text: string } | { type: "image"; mimeType: string; imageBase64: string } };

export function ModerationQueue() {
  const { text } = useText();
  const { ask, confirmation } = useActionDialog();
  const [status, setStatus] = useState<Status>("PENDING");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const endpoint = "/api/platform/moderation";
  const queue = useResource<{ entries: Entry[] }>(endpoint + "?status=" + status);
  const labels = { PENDING: text("待审核", "Pending"), APPROVED: text("已通过", "Approved"), REJECTED: text("已拒绝", "Rejected") };
  const sources: Record<string, string> = {
    ai: text("站点 AI", "Site AI"), gateway: text("第三方网关", "External gateway"),
    ai_unavailable: text("站点 AI 不可用", "Site AI unavailable"), gateway_unavailable: text("第三方网关不可用", "External gateway unavailable"),
  };

  async function lookup(id: string) {
    setBusy(true); setFailure(""); setNotice(""); setSelected(null);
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
        await request(endpoint, "PATCH", { id: entry.id, status: value });
        setSelected({ ...entry, status: value, reviewedAt: new Date().toISOString() });
        setNotice(text("复核结果已保存", "Review decision saved"));
        await queue.refresh();
      },
    });
  }

  return <section className="system-config-card">
    <div className="system-section-heading"><h3>{text("人工复核", "Manual review")}</h3><p>{text("按编号定位待审内容，或查看最近 50 条记录。", "Find a case by number or view the latest 50 cases.")}</p></div>
    <form className="moderation-search" onSubmit={(event) => { event.preventDefault(); void lookup(search); }}>
      <label className="system-field"><span>{text("审核编号", "Case number")}</span><input className="auth-input" value={search} maxLength={21} placeholder="CP-…" onChange={(event) => setSearch(event.target.value)}/></label>
      <button className="language-button" disabled={busy || !/^CP-[0-9A-F]{18}$/i.test(search.trim())}>{text("按编号查询", "Find case")}</button>
    </form>
    <Notice error={failure || queue.error} loading={queue.loading}/>
    {notice && <p className="notice-card" role="status">{notice}</p>}
    {selected && <section className="moderation-detail evidence-strip">
      <div className="section-heading"><h4>{selected.id}</h4><span className="status-badge">{labels[selected.status]}</span></div>
      <dl className="moderation-meta">
        <div><dt>{text("审核环节", "Stage")}</dt><dd>{selected.stage}</dd></div>
        <div><dt>{text("复核来源", "Review source")}</dt><dd>{sources[selected.source] ?? selected.source}</dd></div>
        <div><dt>{text("账号与空间", "Account and workspace")}</dt><dd>{selected.userId} · {selected.spaceId}</dd></div>
        <div><dt>{text("复核时间", "Reviewed at")}</dt><dd>{selected.reviewedAt ? new Date(selected.reviewedAt).toLocaleString() : "—"}</dd></div>
      </dl>
      {selected.content.type === "text" ? <pre className="source-text">{selected.content.text}</pre> :
        <picture className="review-original"><img alt={text("待复核图片", "Image requiring review")} src={`data:${selected.content.mimeType};base64,${selected.content.imageBase64}`}/></picture>}
      {selected.status === "PENDING" && <div className="system-config-actions">
        <button className="send-button" disabled={busy} onClick={() => void decide("APPROVED")}>{text("审核通过", "Approve")}</button>
        <button className="language-button danger-button" disabled={busy} onClick={() => void decide("REJECTED")}>{text("拒绝内容", "Reject")}</button>
      </div>}
    </section>}
    <div className="system-config-actions">
      <RoundedSelect className="auth-input" aria-label={text("筛选审核状态", "Filter review status")} value={status} onChange={(event) => setStatus(event.target.value as Status)}>
        {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </RoundedSelect>
      <button className="language-button" disabled={queue.loading} onClick={() => void queue.refresh()}>{text("刷新队列", "Refresh queue")}</button>
    </div>
    {!queue.loading && queue.data?.entries.length === 0 && <p className="page-muted">{text("没有符合条件的审核记录。", "No matching cases.")}</p>}
    {queue.data?.entries.map((entry) => <button type="button" className="report-list-item analysis-history-item" key={entry.id} disabled={busy} onClick={() => void lookup(entry.id)}>
      <strong>{entry.id}</strong><small>{sources[entry.source] ?? entry.source} · {entry.stage} · {new Date(entry.createdAt).toLocaleString()}</small>
    </button>)}
    {confirmation}
  </section>;
}
