import StatusPage from "@/components/status-page";

export const metadata = { robots: { index: false } };

export default function ServiceUnavailable() {
  return <StatusPage code={503}/>;
}
