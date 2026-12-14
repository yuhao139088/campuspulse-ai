"use client";
import StatusPage from "@/components/status-page";

export default function ErrorPage({ retry }: { retry: () => void }) {
  return <html lang="zh-CN"><body style={{ margin: 0 }}><StatusPage code={500} retry={retry}/></body></html>;
}
