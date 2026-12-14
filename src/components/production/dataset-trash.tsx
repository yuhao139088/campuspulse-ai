"use client";
import StatusPage from "@/components/status-page";
import Link from "next/link";
import { WorkspaceShell } from "@/components/workspace-shell";
import { useActionDialog } from "@/components/action-dialog";
import { Notice, request, useResource, useText } from "@/components/production/shared";
import styles from "@/components/production/dataset-management.module.css";

type Item = { id: string; name: string; rowCount: number; deletedAt: string };

export default function DatasetTrash() {
  const { text, locale } = useText();
  const { data, error, loading, refresh, issue } = useResource<{ items: Item[] }>("/api/datasets/trash");
  const { ask, confirmation } = useActionDialog();
  if (issue != null) return <StatusPage code={issue} retry={refresh}/>;
  return <WorkspaceShell production active="/datasets" title={text("数据集回收站", "Dataset trash")} subtitle="">
    <div className={styles.controls}>
      <Link className="language-button" href="/datasets">{text("返回数据集", "Back to datasets")}</Link>
      <button className="language-button" disabled={loading} onClick={() => void refresh()}>{text("刷新", "Refresh")}</button>
    </div>
    <Notice error={error} loading={loading}/>
    <section className={styles.box + " panel panel-pad"}>
      <h2>{text("已移入回收站", "Deleted datasets")}</h2>
      {data && !data.items.length && <p className="page-muted">{text("回收站为空", "Trash is empty")}</p>}
      {data?.items.map(item => <div className={styles.entry} key={item.id}>
        <div><strong>{item.name}</strong><p className="page-muted">{item.rowCount} {text("行", "rows")} · {new Date(item.deletedAt).toLocaleString(locale)}</p></div>
        <button className="language-button" disabled={loading} onClick={() => ask({
          title: text("恢复数据集", "Restore dataset"), subject: item.name, button: text("恢复", "Restore"),
          description: text("恢复原文件、数据版本及仍可关联的分析和报告。", "Restore the original file, revisions and available links to analyses and reports."),
          run: async () => { await request("/api/datasets/" + encodeURIComponent(item.id), "POST", { action: "restore" }); await refresh(); },
        })}>{text("恢复", "Restore")}</button>
      </div>)}
    </section>
    {confirmation}
  </WorkspaceShell>;
}
