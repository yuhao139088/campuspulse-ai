"use client";
import { useEffect, useState } from "react";
import StatusPage from "@/components/status-page";
import { issueCode, type Issue } from "@/lib/page-issues";
import { ReportMarkdown } from "@/components/production/report-markdown";
import styles from "@/components/production/report-controls.module.css";

export default function SharedReport() {
  const [error, setError] = useState<Issue | null>(null);
  const [content, setContent] = useState("正在读取… / Loading…");
  useEffect(() => {
    const controller = new AbortController();
    const token = location.hash.slice(1);
    fetch("/shared-report/read", { method: "POST", credentials: "omit", cache: "no-store", signal: controller.signal,
      headers: { Authorization: "Bearer " + (/^[\w-]{43}$/.test(token) ? token : "") } })
      .then(async response => {
        if (controller.signal.aborted) return;
        if (!response.ok) setError(response.status === 404 ? 410 : issueCode(response.status));
        else setContent(await response.text());
      }).catch(() => { if (!controller.signal.aborted) setError(0); });
    return () => controller.abort();
  }, []);
  if (error !== null) return <StatusPage code={error}/>;
  return <main className={styles.reader}><p className={styles.kicker}>只读报告 / Read-only report</p><ReportMarkdown markdown={content}/></main>;
}
