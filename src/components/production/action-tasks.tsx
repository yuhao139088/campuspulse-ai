"use client";

import { useState } from "react";
import Link from "next/link";
import { RoundedSelect } from "@/components/rounded-select";
import { Notice, request, useResource, useText } from "./shared";

type Task = { id: string; title: string; status: string; analysisId?: string; assigneeId?: string; dueOn?: string; completionNote?: string };
type TaskData = { tasks: Task[]; members: { id: string; name: string | null }[]; canEdit: boolean };

export function ActionTasks() {
  const { text } = useText();
  const { data, loading, error, refresh } = useResource<TaskData>("/api/tasks");
  return <section className="panel panel-pad workspace-task-board">
    <h3>{text("行动任务", "Action tasks")}</h3>
    <Notice error={error} loading={loading}/>
    {data?.tasks.map((task) => <TaskRow key={task.id} task={task} members={data.members} canEdit={data.canEdit} refresh={refresh}/>)}
    {data && !data.tasks.length && <p className="page-muted">{text("在 AI 分析中将建议加入任务，可在这里分派并跟踪。", "Save actions from AI analysis to assign and track them here.")}</p>}
  </section>;
}

function TaskRow({ task, members, canEdit, refresh }: { task: Task; members: TaskData["members"]; canEdit: boolean; refresh: () => Promise<void> }) {
  const { text } = useText();
  const [editing, setEditing] = useState(false);
  const [assignee, setAssignee] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const done = task.status === "DONE";
  const owner = members.find((member) => member.id === task.assigneeId);
  const ownerLabel = owner?.name || (task.assigneeId ? text("当前负责人不可用", "Assignee unavailable") : text("待分派", "Unassigned"));

  async function update(fields: { status?: string; assigneeId?: string | null; dueOn?: string | null; completionNote?: string }) {
    setError(""); setBusy(true);
    try { await request("/api/tasks", "PATCH", { id: task.id, ...fields }); await refresh(); setEditing(false); setNote(""); }
    catch (failure) { setError(failure instanceof Error ? failure.message : text("更新任务失败", "Task update failed")); }
    finally { setBusy(false); }
  }

  return <article className="workspace-task">
    <header><h4>{task.title}</h4><span className={`status-badge ${done ? "ready" : "processing"}`}>{done ? text("已完成", "Done") : text("待完成", "Open")}</span></header>
    <p className="page-muted">{text("负责人", "Assignee")} · {ownerLabel}　{task.dueOn && `${text("截止", "Due")} · ${task.dueOn}`}</p>
    {task.completionNote && <p className="workspace-task-note">{text("完成说明", "Completion note")} · {task.completionNote}</p>}
    <Notice error={error}/>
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
