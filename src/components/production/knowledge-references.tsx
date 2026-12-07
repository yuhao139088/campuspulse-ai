"use client";
import { useState } from "react";
import { useActionDialog } from "@/components/action-dialog";
import { Notice, request, useResource, useText } from "./shared";

type Reference = { id: string; title: string; content: string; version: number };

export function KnowledgeReferences() {
  const { text } = useText();
  const { ask, confirmation } = useActionDialog();
  const url = "/api/knowledge/references";
  const { data, error, loading, refresh } = useResource<{ references: Reference[]; canEdit: boolean }>(url);
  const [selected, setSelected] = useState<Reference | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  function select(reference: Reference | null) {
    setSelected(reference);
    setTitle(reference?.title ?? "");
    setContent(reference?.content ?? "");
    setFailure("");
  }

  async function save() {
    if (busy || !title.trim() || !content.trim()) return;
    setBusy(true);
    setFailure("");
    try {
      const identity = selected ? { id: selected.id, version: selected.version } : {};
      await request(url, selected ? "PUT" : "POST", { ...identity, title, content });
      select(null);
      await refresh();
    } catch (problem) { setFailure(problem instanceof Error ? problem.message : "Unable to save reference"); }
    finally { setBusy(false); }
  }

  return <section className="panel panel-pad knowledge-panel" aria-busy={loading || busy}>
    <h3>{text("空间知识库", "Workspace knowledge")}</h3>
    <p className="page-muted">{text("添加制度、统计口径和运营说明，供分析引用。", "Add policies, metric definitions and operating guidance for analysis.")}</p>
    <Notice error={failure || error} loading={loading}/>
    {data?.references.map((reference) => <details className="evidence-strip" key={reference.id}>
      <summary>{reference.title} · v{reference.version}</summary><p className="reference-text">{reference.content}</p>
      {data.canEdit && <button type="button" disabled={busy} className="language-button" onClick={() => select(reference)}>{text("编辑资料", "Edit reference")}</button>}
    </details>)}
    {data?.canEdit && <form className="knowledge-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label className="auth-label">{text("资料标题", "Reference title")}<input className="auth-input" value={title} maxLength={120} disabled={busy} onChange={(event) => setTitle(event.target.value)}/></label>
      <label className="auth-label">{text("资料正文", "Reference content")}<textarea className="auth-input" rows={4} value={content} maxLength={4000} disabled={busy} onChange={(event) => setContent(event.target.value)}/></label>
      <div className="report-downloads">
        <button className="send-button" disabled={busy || !title.trim() || !content.trim()}>{selected ? text("保存新版本", "Save new version") : text("添加资料", "Add reference")}</button>
        {selected && <><button type="button" className="language-button" disabled={busy} onClick={() => select(null)}>{text("取消编辑", "Cancel edit")}</button><button type="button" className="language-button danger-button" disabled={busy} onClick={() => ask({
          title: text("删除知识资料", "Delete reference"), subject: selected.title, danger: true,
          description: text("此资料将从空间知识库中移除。", "The reference will be removed from this workspace’s knowledge library."),
          button: text("确认删除", "Delete reference"),
          run: async () => { await request(url, "DELETE", { id: selected.id, version: selected.version }); select(null); await refresh(); },
        })}>{text("删除资料", "Delete reference")}</button></>}
      </div>
    </form>}
    {confirmation}
  </section>;
}
