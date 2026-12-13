import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import css from "./report-controls.module.css";

export function ReportMarkdown({ markdown, internal = false }: { markdown: string; internal?: boolean }) {
  return <div className={css.markdown + " prose-report"}>
    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={["img", "input"]} components={{
      a: ({ href, children }) => internal && href && /^\/(?:analysis\?analysis=|datasets\/)/.test(href)
        ? <Link prefetch={false} href={href}>{children}</Link> : <span>{children}</span>,
      table: ({ children }) => <div className={css.tableWrap}><table>{children}</table></div>,
    }}>{markdown}</ReactMarkdown>
  </div>;
}
