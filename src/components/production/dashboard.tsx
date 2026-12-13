"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, CheckCircle2, ChevronDown, FileChartColumn, ListChecks, Sparkles } from "lucide-react";
import { WorkspaceShell } from "@/components/workspace-shell";
import { Notice, useResource, useText } from "./shared";
import { ActionTasks, type TaskData } from "./action-tasks";
import styles from "./workspace.module.css";

type DashboardData = TaskData & {
  user: { id: string; name: string | null };
  space: { id: string; name: string };
  role: string | null;
  datasets: { id: string; name: string; rowCount: number; status: string }[];
  analyses: { id: string; prompt: string }[];
  reports: { id: string; title: string }[];
  logs: { id: string; action: string; createdAt: string }[];
  counts: { datasets: number; analyses: number; reports: number };
  health: number | null;
};

function FirstSteps({ data, text }: { data: DashboardData; text: ReturnType<typeof useText>["text"] }) {
  const { counts, canEdit } = data;
  const steps = [
    { href: "/datasets", done: counts.datasets > 0, label: canEdit ? text("导入数据并检查字段", "Import data and check fields") : text("查看数据集", "Explore datasets") },
    { href: "/analysis", done: counts.analyses > 0, label: canEdit ? text("提出问题并核对证据", "Ask a question and verify evidence") : text("查看分析依据", "Review analysis evidence") },
    { href: "/reports", done: counts.reports > 0, label: canEdit ? text("生成首份报告", "Create your first report") : text("阅读团队报告", "Read team reports") },
  ];
  const completed = steps.filter(({ done }) => done).length;
  const key = "campuspulse.guide." + data.user.id + "." + data.space.id;
  const [expanded, setExpanded] = useState(() => {
    try { return (localStorage.getItem(key) ?? (completed < steps.length ? "open" : "closed")) === "open"; }
    catch { return completed < steps.length; }
  });
  return <section className={styles.guide}>
    <button aria-expanded={expanded} aria-controls="workspace-steps" onClick={() => {
      setExpanded(!expanded);
      try { localStorage.setItem(key, expanded ? "closed" : "open"); } catch { /* Session only. */ }
    }}>
      <ListChecks size={19} aria-hidden="true"/><strong>{text("新手引导", "Getting started")}</strong>
      <small><span className={styles.progress} aria-hidden="true">{steps.map(step =>
        <i key={step.href} data-done={step.done}/>)}</span>
        <span className={styles.guideCaption}>{text("空间进度", "Workspace progress")}</span>{completed}/{steps.length}
      </small><ChevronDown size={17} aria-hidden="true"/>
    </button>
    <div id="workspace-steps" hidden={!expanded}>
      {steps.map(({ href, done, label }, index) => <Link key={href} href={href}>
        {done ? <CheckCircle2 size={18} aria-label={text("已完成", "Completed")}/> : <b>{index + 1}</b>}
        <span>{label}</span><ArrowUpRight size={15} aria-hidden="true"/>
      </Link>)}
    </div>
  </section>;
}

export default function ProductionDashboard() {
  const { text, locale } = useText();
  const [focus] = useState(() => typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("task") ?? "");
  const url = focus ? "/api/dashboard?task=" + encodeURIComponent(focus) : "/api/dashboard";
  const { data, error, loading, refresh } = useResource<DashboardData>(url);
  const hour = new Date().getHours();
  const greeting = text(hour < 6 ? "夜深了" : hour < 11 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好", hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening");
  const metrics = [
    [text("就绪数据集", "Ready datasets"), data?.counts.datasets],
    [text("分析记录", "Analyses"), data?.counts.analyses],
    [text("报告", "Reports"), data?.counts.reports],
    [text("平均数据质量", "Average quality"), data?.health == null ? "—" : data.health + "%"],
  ];
  const statuses: Record<string, string> = {
    PROCESSING: text("待校对", "Review pending"), ERROR: text("导入失败", "Import failed"), UPLOADING: text("上传中", "Uploading"),
  };
  return <WorkspaceShell production active="/dashboard" title="" subtitle="">
    <Notice error={error} loading={loading}/>
    {error && <button className="language-button" disabled={loading} onClick={() => void refresh()}>{text("重试", "Retry")}</button>}
    {data && <>
      <div className={styles.row}>
        <div><div className="section-eyebrow">{data.space.name}</div>
          <h2 className="page-heading">{greeting}{data.user.name && text("，", ", ") + data.user.name}</h2>
        </div>
        <div className={styles.actions}>
          <Link className="language-button" href="#tasks"><ListChecks size={16}/>{text("行动任务", "Tasks")}</Link>
          <Link className="language-button" href="/analysis"><Sparkles size={16}/>{data.canEdit ? text("开始分析", "Start analysis") : text("分析记录", "Analysis history")}</Link>
          <Link className="send-button" href="/datasets">{data.canEdit ? text("导入数据", "Import data") : text("浏览数据", "Browse data")}</Link>
        </div>
      </div>
      <FirstSteps data={data} text={text}/>
      <div className={styles.metrics}>{metrics.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
      {focus && <ActionTasks initial={data} focus={focus}/>}
      <div className={styles.recent}>
        <section className="panel panel-pad"><h3>{text("近期数据", "Recent datasets")}</h3>
          {data.datasets.map((item) => <Link className={styles.item} key={item.id} href={"/datasets/" + encodeURIComponent(item.id)}>
            <span>{item.name}</span><small>{statuses[item.status] ?? item.rowCount + text(" 行", " rows")}</small>
          </Link>)}
          {!data.datasets.length && <div className={styles.empty}>
            {data.canEdit ? <Link href="/datasets">{text("还没有数据，导入 CSV、Excel 或图片开始分析 →", "Import a CSV, Excel file or image to get started →")}</Link> :
              text("此空间暂无数据。请联系编辑者导入文件。", "No data yet. Ask an editor to import a file.")}
          </div>}
        </section>
        <section className="panel panel-pad"><h3>{text("分析与报告", "Analysis & reports")}</h3>
          {data.analyses.map((item) => <Link className={styles.item} key={"a" + item.id} href={"/analysis?analysis=" + encodeURIComponent(item.id)}>
            <Sparkles size={16} aria-label={text("分析", "Analysis")}/><span>{item.prompt}</span></Link>)}
          {data.reports.map((item) => <Link className={styles.item} key={"r" + item.id} href={"/reports?report=" + encodeURIComponent(item.id)}>
            <FileChartColumn size={16} aria-label={text("报告", "Report")}/><span>{item.title}</span></Link>)}
          {!data.analyses.length && !data.reports.length && <div className={styles.empty}>
            {data.canEdit && data.counts.datasets ? <Link href="/analysis">{text("选择就绪数据集，提出第一个问题 →", "Choose a ready dataset and ask your first question →")}</Link> :
              text("团队保存的分析和报告会显示在这里。", "Saved analyses and reports will appear here.")}
          </div>}
        </section>
      </div>
      {!focus && <ActionTasks initial={data} focus=""/>}
      <section className={`panel panel-pad ${styles.activity}`}><h3>{text("最近操作", "Recent activity")}</h3>
        {data.logs.map((log) => <div className={styles.item} key={log.id}><span>{log.action}</span><time dateTime={log.createdAt}>{new Date(log.createdAt).toLocaleString(locale === "zh" ? "zh-CN" : "en")}</time></div>)}
        {!data.logs.length && <div className={styles.empty}>{text("当前空间暂无操作记录。", "No activity recorded in this workspace yet.")}</div>}
      </section>
    </>}
  </WorkspaceShell>;
}
