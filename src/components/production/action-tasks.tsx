"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { RoundedSelect } from "@/components/rounded-select";
import { Notice, request, useResource, useText } from "./shared";

import styles from "./workspace.module.css";

type Task = { id: string; title: string; status: string; analysisId?: string | null; assigneeId?: string | null; dueOn?: string | null; completionNote?: string | null };
export type TaskData = { tasks: Task[]; members: { id: string; name: string | null }[]; canEdit: boolean; total: number; page: number; pageSize: number };

export function ActionTasks({ initial, focus }: { initial: TaskData; focus: string }) {
  const { text } = useText();
  const section = useRef<HTMLElement>(null);
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(1);
  const [changed, setChanged] = useState(false);
  const query = new URLSearchParams({ section: "tasks", page: String(page) });
  if (filter) query.set("status", filter);
  if (focus) query.set("task", focus);
  const endpoint = changed ? "/api/dashboard?" + query : "";
  const resource = useResource<TaskData>(endpoint);
  const refreshingInitial = !resource.url && page === 1 && !filter;
  const data = !changed || refreshingInitial ? initial : resource.url === endpoint ? resource.data : null;
  const members = data?.members;
  const owners = useMemo(() => new Map(members?.map((member) => [member.id, member])), [members]);
  const pages = data ? Math.ceil(data.total / data.pageSize) : 0;
  useEffect(() => {
    if (focus || window.location.hash === "#tasks") section.current?.scrollIntoView?.({ block: "start" });
  }, [focus]);

  function navigate(next: number, status = filter) {
    if (next === page && status === filter) return;
    setChanged(true);
    setPage(next);
    setFilter(status);
    section.current?.scrollIntoView?.({ block: "start" });
  }

  async function refresh() {
    if (changed) await resource.refresh();
    else setChanged(true);
  }

  return <section id="tasks" ref={section} className={`panel panel-pad workspace-task-board ${styles.board}`}>
    <div className={styles.row}>
      <h3 aria-live="polite">{text("行动任务", "Action tasks")} {data && <small>· {data.total}</small>}</h3>
      {focus ? <a href="/dashboard#tasks" className="language-button">{text("查看全部任务", "View all tasks")}</a> :
        <div className={styles.filters} role="group" aria-label={text("任务状态", "Task status")}>
          {[["", text("全部", "All")], ["OPEN", text("待完成", "Open")], ["DONE", text("已完成", "Done")]].map(([status, label]) =>
            <button key={status} type="button" aria-pressed={status === filter} onClick={() => navigate(1, status)}>{label}</button>)}
        </div>}
    </div>
    {changed && <Notice error={resource.error} loading={resource.loading || (!data && !resource.error)}/>}
    {resource.error && <button className="language-button" onClick={() => void resource.refresh()}>{text("重试", "Retry")}</button>}
    {data?.tasks.map((task) => <TaskRow key={task.id} task={task} text={text} owner={owners.get(task.assigneeId ?? "")} members={data.members} canEdit={data.canEdit} refresh={refresh}/>)}
    {data && !data.tasks.length && <div className={styles.empty}>
      {focus ? text("该任务已移除或不在当前空间。", "This task is unavailable in this workspace.") :
        filter || page > 1 ? text("本页没有符合条件的任务。", "No matching tasks on this page.") :
        data.canEdit ? <Link href="/analysis">{text("暂无任务，前往 AI 分析将建议加入任务 →", "No tasks yet. Save a suggestion from AI analysis →")}</Link> :
        text("暂无任务。成员创建任务后可在这里跟踪进度。", "Tasks will appear here when your team creates them.")}
    </div>}
    {data && (pages > 1 || page > 1) && <div className={styles.row}>
      <button className="language-button" disabled={page <= 1} onClick={() => navigate(page - 1)}>{text("上一页", "Previous")}</button>
      <span aria-live="polite">{page} / {Math.max(page, pages)}</span>
      <button className="language-button" disabled={page >= pages} onClick={() => navigate(page + 1)}>{text("下一页", "Next")}</button>
    </div>}
  </section>;
}

function TaskRow({ task, members, canEdit, refresh, text, owner }: { text: ReturnType<typeof useText>["text"]; owner?: TaskData["members"][number]; task: Task; members: TaskData["members"]; canEdit: boolean; refresh: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [assignee, setAssignee] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const done = task.status === "DONE";
  const ownerLabel = owner?.name || (task.assigneeId ? text("当前负责人不可用", "Assignee unavailable") : text("待分派", "Unassigned"));

  async function update(fields: { status?: string; assigneeId?: string | null; dueOn?: string | null; completionNote?: string }) {
    setError(""); setBusy(true);
    try { await request("/api/tasks", "PATCH", { id: task.id, ...fields }); await refresh(); setEditing(false); setNote(""); }
    catch (failure) { setError(failure instanceof Error ? failure.message : text("更新任务失败", "Task update failed")); }
    finally { setBusy(false); }
  }

  return <article className={`workspace-task ${styles.task}`}>
    <header><h4>{task.title}</h4><span className={`status-badge ${done ? "ready" : "processing"}`}>{done ? text("已完成", "Done") : text("待完成", "Open")}</span></header>
    <p className="page-muted">{text("负责人", "Assignee")} · {ownerLabel}　{task.dueOn && `${text("截止", "Due")} · ${task.dueOn}`}</p>
    {task.completionNote && <p className="workspace-task-note">{text("完成说明", "Completion note")} · {task.completionNote}</p>}
    {error && <Notice error={error}/>}
    <div className="workspace-task-actions">
      {task.analysisId && <Link className="language-button" href={`/analysis?analysis=${encodeURIComponent(task.analysisId)}`}>{text("来源分析", "Source analysis")}</Link>}
      {canEdit && <button type="button" className="language-button" aria-expanded={editing} disabled={busy} onClick={() => {
        setAssignee(owner?.id ?? ""); setDueOn(task.dueOn ?? ""); setEditing(!editing);
      }}>{text("分派与截止日期", "Assignment and due date")}</button>}
      {canEdit && done && <button type="button" className="language-button" disabled={busy} onClick={() => void update({ status: "OPEN" })}>{text("重新打开", "Reopen")}</button>}
    </div>
    {canEdit && editing && <form className="workspace-task-fields" onSubmit={(event) => { event.preventDefault(); void update({ assigneeId: assignee || null, dueOn: dueOn || null }); }}>
      <label className="auth-label">{text("负责人", "Assignee")}<RoundedSelect aria-label={text("负责人", "Assignee")} disabled={busy} value={assignee} onChange={(event) => setAssignee(event.target.value)}><option value="">{text("待分派", "Unassigned")}</option>{members.map((member) => <option key={member.id} value={member.id}>{member.name || member.id}</option>)}</RoundedSelect></label>
      <label className="auth-label">{text("截止日期", "Due date")}<input className="auth-input" type="date" disabled={busy} value={dueOn} onChange={(event) => setDueOn(event.target.value)}/></label>
      <button className="send-button" disabled={busy}>{text("保存分派", "Save assignment")}</button>
    </form>}
    {canEdit && !done && <form className="workspace-task-fields" onSubmit={(event) => { event.preventDefault(); void update({ status: "DONE", completionNote: note }); }}>
      <label className="auth-label">{text("完成说明（选填）", "Completion note (optional)")}<input className="auth-input" maxLength={1000} disabled={busy} value={note} onChange={(event) => setNote(event.target.value)}/></label>
      <button className="language-button" disabled={busy}>{text("标为完成", "Mark done")}</button>
    </form>}
  </article>;
}
