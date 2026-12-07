"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ShieldCheck, TriangleAlert, X } from "lucide-react";
import { useAppLocale } from "@/lib/locale";

type Action = {
  title: string;
  description?: string;
  subject?: string;
  button: string;
  danger?: boolean;
  input?: { label: string; value?: string };
  run: (value: string) => void | Promise<void>;
};

export function useActionDialog() {
  const [action, setAction] = useState<Action | null>(null);
  return { ask: setAction, confirmation: action && <ActionDialog action={action} dismiss={() => setAction(null)}/> };
}

function ActionDialog({ action, dismiss }: { action: Action; dismiss: () => void }) {
  const [locale] = useAppLocale();
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const initialFocus = useRef<HTMLElement | null>(null);
  const running = useRef(false);
  const [value, setValue] = useState(action.input?.value ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const zh = locale === "zh";
  const Symbol = action.danger ? TriangleAlert : ShieldCheck;
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    if (element && !element.open) element.showModal();
    initialFocus.current?.focus();
    return () => {
      if (element?.open) element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  async function submit() {
    if (running.current || (action.input && !value.trim())) return;
    running.current = true;
    setBusy(true);
    setError("");
    try { await action.run(value.trim()); dismiss(); }
    catch (problem) { setError(problem instanceof Error ? problem.message : zh ? "操作失败，请重试。" : "Operation failed. Please retry."); }
    finally { running.current = false; setBusy(false); }
  }

  return <dialog ref={dialog} className="factor-dialog action-dialog" aria-labelledby={titleId} aria-describedby={descriptionId} onCancel={(event) => { event.preventDefault(); if (!running.current) dismiss(); }}>
    <div className="factor-dialog-heading">
      <span className={action.danger ? "factor-symbol action-danger-symbol" : "factor-symbol"}><Symbol size={22} aria-hidden="true"/></span>
      <button className="icon-button" type="button" disabled={busy} onClick={dismiss} aria-label={zh ? "关闭确认窗口" : "Close confirmation"}><X size={18}/></button>
    </div>
    <h2 id={titleId}>{action.title}</h2>
    <div id={descriptionId}>{action.subject && <strong className="action-dialog-subject">{action.subject}</strong>}{action.description && <p>{action.description}</p>}</div>
    <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      {action.input && <label className="auth-label">{action.input.label}<input className="auth-input" ref={(element) => { initialFocus.current = element; }} maxLength={80} disabled={busy} value={value} onChange={(event) => setValue(event.target.value)}/></label>}
      {error && <div className="auth-error" role="alert">{error}</div>}
      <div className="action-dialog-buttons">
        <button className="language-button" type="button" ref={!action.input ? (element) => { initialFocus.current = element; } : undefined} disabled={busy} onClick={dismiss}>{zh ? "取消" : "Cancel"}</button>
        <button className={action.danger ? "language-button action-danger-button" : "send-button"} disabled={busy || Boolean(action.input && !value.trim())}>{busy ? zh ? "处理中…" : "Working…" : action.button}</button>
      </div>
    </form>
  </dialog>;
}
