"use client";
import { LocaleProvider } from "@/lib/locale";
import StatusPage from "@/components/status-page";

export default function ErrorPage({ retry }: { retry: () => void }) {
  return <html lang="zh-CN"><body style={{ margin: 0 }}><LocaleProvider initial="zh"><StatusPage code={500} retry={retry}/></LocaleProvider></body></html>;
}
