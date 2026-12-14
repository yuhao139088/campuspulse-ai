"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowUpRight, Search, X } from "lucide-react";
import type { Locale } from "@/lib/locale";
import styles from "./workspace.module.css";

type Hit = { kind: "dataset" | "analysis" | "report" | "task"; id: string; label: string };

function target({ kind, id }: Hit) {
  const key = encodeURIComponent(id);
  return { dataset: "/datasets/" + key, analysis: "/analysis?analysis=" + key, report: "/reports?report=" + key, task: "/dashboard?task=" + key + "#tasks" }[kind];
}

// Backdrop clicks target the dialog itself, as do clicks on its inner padding.
function onBackdrop(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
}

export function WorkspaceSearch({ locale, canEdit, platform, space }: { locale: Locale; canEdit: boolean; platform?: boolean; space?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pressedOutside = useRef(false);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; hits: Hit[]; error?: boolean } | null>(null);
  const term = query.trim();
  const text = (zh: string, en: string) => locale === "zh" ? zh : en;
  const title = text("全局搜索", "Search workspace");
  const labels = { dataset: text("数据集", "Dataset"), analysis: text("分析", "Analysis"), report: text("报告", "Report"), task: text("任务", "Task") };
  const actions = [
    ["/datasets", canEdit ? text("导入数据", "Import data") : text("浏览数据", "Browse data")],
    ["/analysis", canEdit ? text("开始分析", "Start analysis") : text("分析记录", "Analysis history")],
    ["/canvas", text("图表画布", "Chart canvas")],
    ["/reports", text("报告中心", "Reports")],
    ["/dashboard#tasks", text("行动任务", "Action tasks")],
    ["/settings", text("系统设置", "Settings")],
    ...(platform ? [["/platform", text("平台管理", "Platform management")]] : []),
  ];

  function open() {
    dialog.current?.showModal();
    input.current?.focus();
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !event.isComposing && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        open();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/search?q=" + encodeURIComponent(term), { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const { results } = await response.json();
        if (!controller.signal.aborted) setResult({ query: term, hits: results });
      } catch {
        if (!controller.signal.aborted) setResult({ query: term, hits: [], error: true });
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [term]);

  const pending = term && result?.query !== term;
  return <>
    <button type="button" className={styles.search} onClick={open} aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" aria-label={title}>
      <Search size={17} aria-hidden="true"/>{title}<kbd>Ctrl / ⌘ K</kbd>
    </button>
    <dialog ref={dialog} className={styles.dialog} aria-label={title} onClose={() => { pressedOutside.current = false; setQuery(""); setResult(null); }}
      onPointerDown={event => { pressedOutside.current = event.isPrimary && event.button === 0 && onBackdrop(event); }}
      onPointerCancel={() => { pressedOutside.current = false; }}
      onClick={event => {
        if (pressedOutside.current && onBackdrop(event)) event.currentTarget.close();
        pressedOutside.current = false;
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.currentTarget.close();
          return;
        }
        const links = Array.from(event.currentTarget.querySelectorAll("a"));
        if (event.key === "Enter" && event.target === input.current) {
          event.preventDefault();
          links[0]?.click();
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const index = links.indexOf(document.activeElement as HTMLAnchorElement);
          const next = event.key === "ArrowDown" ? index + 1 : index < 0 ? links.length - 1 : index - 1;
          (links[next] ?? input.current)?.focus();
        }
      }}>
      <div className={styles.searchBox}>
        <Search size={18} aria-hidden="true"/>
        <input ref={input} type="search" maxLength={100} value={query} aria-label={title}
          onChange={(event) => { setQuery(event.target.value); if (event.target.value.trim() !== term) setResult(null); }}
          title={text("数据集、分析、报告或任务", "Datasets, analyses, reports or tasks")}
          placeholder={text("搜索当前空间", "Search workspace")}/>
        <button type="button" onClick={() => dialog.current?.close()} aria-label={text("关闭搜索", "Close search")}><X size={20}/></button>
      </div>
      <p>{space || text("当前空间", "Current workspace")} · {term ? text("每类最多显示 6 条", "Up to 6 per category") : text("快捷操作", "Quick actions")}</p>
      <div className={styles.results} onClick={(event) => { if ((event.target as Element).closest("a")) dialog.current?.close(); }}>
        {!term ? actions.map(([href, label]) => <a href={href} key={href}>{label}<ArrowUpRight size={16} aria-hidden="true"/></a>) :
          pending ? <p role="status">{text("搜索中…", "Searching…")}</p> :
          result?.error ? <p role="alert">{text("搜索失败，请检查登录状态并重试。", "Search failed. Check your session and try again.")}</p> :
          !result?.hits.length ? <p role="status">{text("当前空间没有匹配项，请换个关键词。", "No matches in this workspace. Try another keyword.")}</p> :
          result.hits.map((hit) => <a key={hit.kind + hit.id} href={target(hit)}><small>{labels[hit.kind]}</small><span>{hit.label}</span><ArrowUpRight size={16} aria-hidden="true"/></a>)}
      </div>
    </dialog>
  </>;
}
