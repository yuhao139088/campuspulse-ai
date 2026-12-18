import type { Metadata } from "next";
import "animate.css";
import "./globals.css";
import { cache } from "react";
import { cookies } from "next/headers";
import { LocaleProvider } from "@/lib/locale";
import { localeStorageKey } from "@/lib/display-preferences";
import { pageAccount } from "@/lib/page-account";
import { defaultSite, siteConfig } from "@/lib/system-config";
export const dynamic = "force-dynamic";

// Older versions kept choices only in localStorage. Resolve those before the
// first paint while the provider migrates them to request-readable cookies.
const restoreDisplay = `(() => {
  try {
    const root = document.documentElement;
    const id = document.currentScript.dataset.account;
    if (id) {
      const read = key => localStorage.getItem(key + ":" + id) ?? localStorage.getItem(key);
      const theme = read("campuspulse-theme");
      const motion = read("campuspulse-motion");
      if (theme === "light" || theme === "dark") root.dataset.theme = theme;
      if (motion === "reduced" || motion === "enabled") root.dataset.motion = motion;
    }
    const locale = localStorage.getItem("campuspulse.locale");
    if ((locale === "en" || locale === "zh") && !root.lang.startsWith(locale)) {
      root.dataset.localePending = "";
      setTimeout(() => delete root.dataset.localePending, 2500);
    }
  } catch {}
})();`;

const readSite = cache(() => siteConfig().catch(() => defaultSite));

export async function generateMetadata(): Promise<Metadata> {
  const site = await readSite();
  return { title: site.name + " — Campus intelligence, made actionable", description: site.description, icons: { icon: "/campuspulse-icon.svg" } };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const [jar, site, account] = await Promise.all([cookies(), readSite(), pageAccount().catch(() => null)]);
  const preferred = jar.get(localeStorageKey)?.value;
  const locale = preferred === "zh" || preferred === "en" ? preferred
    : account?.locale ?? (site.defaultLocale === "en" ? "en" : "zh");
  return (
    <html suppressHydrationWarning lang={locale === "en" ? "en" : "zh-CN"}
      data-theme={account?.light ? "light" : "dark"}
      data-motion={account?.motion === false ? "reduced" : "enabled"}>
      <head><script data-account={account?.id} dangerouslySetInnerHTML={{ __html: restoreDisplay }} /></head>
      <body><LocaleProvider initial={locale}>{children}</LocaleProvider></body>
    </html>
  );
}
