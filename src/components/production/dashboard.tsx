"use client";
import { useState } from "react";
import Link from "next/link";
import { WorkspaceShell } from "@/components/workspace-shell";
import { Notice, request, useResource, useText } from "./shared";

type DashboardData = {
  user: { name: string };
  space: { name: string };
  datasets: { id: string; name: string; rowCount: number; status: string }[];
  analyses: { id: string; prompt: string }[];
  reports: { id: string; title: string }[];
  tasks: { id: string; title: string; status: string; analysisId?: string | null }[];
  logs: { id: string; action: string; createdAt: string }[];
  counts?: { datasets: number; analyses: number; reports: number };
  health: number | null;
};

export default function ProductionDashboard() {
  const { text, locale } = useText();
  const { data, error, loading, refresh } = useResource<DashboardData>("/api/dashboard");
  const [failure, setFailure] = useState("");
  const [pending, setPending] = useState("");
  const hour = new Date().getHours();
  const greeting = text(hour < 6 ? "夜深了" : hour < 11 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好", hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening");

  async function updateTask(id: string, done: boolean) {
    setFailure("");
    setPending(id);
    try { await request("/api/tasks", "PATCH", { id, status: done ? "DONE" : "OPEN" }); await refresh(); }
    catch (problem) { setFailure(problem instanceof Error ? problem.message : "Unable to update task"); }
    finally { setPending(""); }
  }

  const counts = data?.counts;
  const metrics = [
    [text("就绪数据集", "Ready datasets"), counts?.datasets ?? data?.datasets.length],
    [text("分析记录", "Analyses"), counts?.analyses ?? data?.analyses.length],
    [text("报告", "Reports"), counts?.reports ?? data?.reports.length],
    [text("平均数据质量", "Average data quality"), data?.health == null ? undefined : `${data.health}%`],
  ];
  return <WorkspaceShell production active="/dashboard" title="" subtitle="">
    <Notice error={failure || error} loading={loading}/>
    <div className="page-toolbar"><div>
      <div className="section-eyebrow">{data?.space.name}</div>
      <h2 className="page-heading">{greeting}{data?.user.name ? `${text("，", ", ")}${data.user.name}` : ""}</h2>
      <p className="page-muted">{text("每项统计均来自当前工作空间", "All metrics come from the active workspace")}</p>
    </div><Link className="send-button" href="/datasets">{text("导入数据", "Import data")}</Link></div>
    <div className="grid grid-4">{metrics.map(([label, value]) => <div className="panel panel-pad metric" key={label}><span className="metric-label">{label}</span><strong className="metric-value">{value ?? "—"}</strong></div>)}</div>
    <div className="grid grid-main" style={{ marginTop: 20 }}>
      <section className="panel panel-pad"><h3>{text("近期数据", "Recent datasets")}</h3>
        {data?.datasets.map((item) => <Link className="report-list-item" key={item.id} href={`/datasets/${encodeURIComponent(item.id)}`}>{item.name}<span className="status-badge ready">{item.status === "PROCESSING" ? text("待校对", "Review pending") : `${item.rowCount} ${text("行", "rows")}`}</span></Link>)}
        {data && !data.datasets.length && <div className="analysis-empty"><Link className="send-button" href="/datasets">{text("开始导入", "Start importing")}</Link></div>}
      </section>
      <section className="panel panel-pad"><h3>{text("分析与报告", "Analysis & reports")}</h3>
        {data?.analyses.map((item) => <Link className="report-list-item" key={item.id} href={`/analysis?analysis=${encodeURIComponent(item.id)}`}>{item.prompt}</Link>)}
        {data?.reports.map((item) => <Link className="report-list-item" key={item.id} href={`/reports?report=${encodeURIComponent(item.id)}`}>{item.title}</Link>)}
      </section>
    </div>
    <section className="panel panel-pad" style={{ marginTop: 20 }}><h3>{text("行动任务", "Action tasks")}</h3>
      {data?.tasks.map((task) => <div className="setting-row" key={task.id}>
        <label><input type="checkbox" checked={task.status === "DONE"} disabled={Boolean(pending)} onChange={(event) => void updateTask(task.id, event.target.checked)}/> {task.title}</label>
        {task.analysisId && <Link className="language-button" href={`/analysis?analysis=${encodeURIComponent(task.analysisId)}`}>{text("来源分析", "Source analysis")}</Link>}
      </div>)}
      {data && !data.tasks.length && <p className="page-muted">{text("在 AI 分析中将建议加入任务，可在这里跟踪执行。", "Save recommendations as tasks from AI analysis to track them here.")}</p>}
    </section>
    <section className="panel panel-pad" style={{ marginTop: 20 }}><h3>{text("最近操作", "Recent activity")}</h3>
      {data?.logs.map((log) => <div className="setting-row" key={log.id}><span>{log.action}</span><small>{new Date(log.createdAt).toLocaleString(locale === "zh" ? "zh-CN" : "en")}</small></div>)}
    </section>
  </WorkspaceShell>;
}
