"use client";
import { useEffect, useState } from "react";
import { ArrowRight, Home, RefreshCw, Sparkles } from "lucide-react";
import { issues, type Issue } from "@/lib/page-issues";
import styles from "./status-page.module.css";

export default function StatusPage({ code, retry }: { code: Issue; retry?: () => void }) {
  const [english, setEnglish] = useState(false);
  useEffect(() => {
    // Stay independent of the preferences, auth and database services on error pages.
    try {
      const en = localStorage.getItem("campuspulse.locale") === "en";
      const timer = setTimeout(() => setEnglish(en), 0);
      return () => clearTimeout(timer);
    } catch { /* Keep the default language if browser storage is blocked. */ }
  }, []);
  const copy = issues[code];
  const title = copy[english ? 2 : 0];
  const t = (zh: string, en: string) => english ? en : zh;
  const canRetry = code === 0 || code === 408 || code === 429 || code >= 500;
  const landing = code === 401 || code === 403;
  return <main className={styles.page} lang={english ? "en" : "zh-CN"} aria-labelledby="error-title">
    <title>{title + " · CampusPulse AI"}</title>
    <section className={styles.wrap}>
      <a className={styles.brand} href="/"><Sparkles aria-hidden size={22}/>CampusPulse AI</a>
      <div className={styles.art} data-offline={code === 0}>
        <svg viewBox="0 0 480 90" aria-hidden="true" preserveAspectRatio="none">
          <path d="M0 52H34L49 32L68 68L86 8L103 52H139M341 52H379L393 28L409 72L426 40L437 52H480" />
        </svg>
        <strong>{code || t("离线", "Offline")}</strong>
      </div>
      <h1 id="error-title">{title}</h1>
      <p>{copy[english ? 3 : 1]}</p>
      <div className={styles.actions}>
        {canRetry && <button type="button" onClick={() => retry ? retry() : window.location.reload()}>
          <RefreshCw aria-hidden size={17}/>{t("重新尝试", "Try again")}
        </button>}
        {landing && <a href={code === 401 ? "/login" : "/dashboard"}>{code === 401 ? t("重新登录", "Sign in") : t("返回工作空间", "Open workspace")}<ArrowRight aria-hidden size={17}/></a>}
        <a href="/"><Home aria-hidden size={17}/>{t("返回首页", "Home")}</a>
        {!landing && !canRetry && code !== 410 && <a href="/dashboard">{t("进入工作空间", "Open workspace")}<ArrowRight aria-hidden size={17}/></a>}
      </div>
    </section>
  </main>;
}
