"use client";
import StatusPage from "@/components/status-page";

export default function ErrorPage({ retry }: { retry: () => void }) {
  return <StatusPage code={500} retry={retry}/>;
}
