"use client";

import { createContext, createElement, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { localeStorageKey, rememberPreference } from "./display-preferences";

export type Locale = "zh" | "en";
export { localeStorageKey };
export const localeEventName = "campuspulse-locale-change";
const LocaleContext = createContext<Locale>("zh");
let memory: Locale | undefined;

function storedLocale() {
  try {
    const value = localStorage.getItem(localeStorageKey);
    if (value === "zh" || value === "en") return value;
  } catch { /* Fall back to the request locale or this tab's selection. */ }
  return memory;
}

export function writeLocale(locale: Locale) {
  try { localStorage.setItem(localeStorageKey, locale); memory = undefined; }
  catch { memory = locale; }
  rememberPreference(localeStorageKey, locale);
  window.dispatchEvent(new CustomEvent<Locale>(localeEventName, { detail: locale }));
}

function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(localeEventName, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(localeEventName, update);
  };
}

export function LocaleProvider({ initial, children }: { initial: Locale; children?: ReactNode }) {
  const locale = useSyncExternalStore(subscribe, () => storedLocale() ?? initial, () => initial);
  useLayoutEffect(() => {
    const stored = storedLocale();
    if (stored && stored !== locale) return;
    document.documentElement.lang = locale === "en" ? "en" : "zh-CN";
    delete document.documentElement.dataset.localePending;
    if (stored) rememberPreference(localeStorageKey, stored);
  }, [locale]);
  return createElement(LocaleContext.Provider, { value: locale }, children);
}

export function useAppLocale() {
  return [useContext(LocaleContext), writeLocale] as const;
}
