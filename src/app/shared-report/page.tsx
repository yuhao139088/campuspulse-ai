"use client";
import { useEffect, useState } from "react";
import { ReportMarkdown } from "@/components/production/report-markdown";
import styles from "@/components/production/report-controls.module.css";

export default function SharedReport() {
  const [content, setContent] = useState("正在读取… / Loading…");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/shared-report/read", { method: "POST", credentials: "omit", cache: "no-store", signal: controller.signal,
      headers: { Authorization: "Bearer " + location.hash.slice(1) } })
      .then(response => response.ok ? response.text() : Promise.reject())
      .then(setContent).catch(() => { if (!controller.signal.aborted) setContent("链接无效、已撤销或过期 / Invalid, revoked or expired link"); });
    return () => controller.abort();
  }, []);
  return <main className={styles.reader}><p className={styles.kicker}>只读报告 / Read-only report</p><ReportMarkdown markdown={content}/></main>;
}
