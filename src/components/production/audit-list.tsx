"use client";
import { ChevronDown } from "lucide-react";
import { auditCopy, type AuditEntry } from "@/lib/audit-copy";
import { useText } from "./shared";
import styles from "./audit-list.module.css";

const fields: Record<string, [string, string]> = {
  components: ["图表数量", "Charts"], rows: ["数据行数", "Rows"], rowCount: ["数据行数", "Rows"],
  name: ["名称", "Name"], title: ["标题", "Title"], datasetId: ["数据集 ID", "Dataset ID"],
  datasetIds: ["相关数据集 ID", "Dataset IDs"], analysisId: ["分析 ID", "Analysis ID"],
  parentAnalysisId: ["上次分析 ID", "Previous analysis ID"], prompt: ["分析问题", "Question"],
  version: ["版本", "Version"], tools: ["工具调用次数", "Tool calls"], id: ["对象 ID", "Object ID"],
  reportId: ["报告 ID", "Report ID"], days: ["有效天数", "Days valid"], caseId: ["审核编号", "Case ID"],
  stage: ["审核环节", "Review stage"], status: ["状态", "Status"], fields: ["配置字段", "Settings"],
  role: ["成员角色", "Member role"], memberId: ["成员 ID", "Member ID"], userId: ["目标用户 ID", "Target user ID"],
  email: ["邮箱", "Email"], recipient: ["收件人", "Recipient"], dueOn: ["截止日期", "Due date"],
  assigneeId: ["负责人 ID", "Assignee ID"], added: ["新增行数", "Added rows"], removed: ["移除行数", "Removed rows"],
  edits: ["修改数", "Edits"], recoverable: ["可恢复", "Recoverable"], auditEnabled: ["启用审计", "Audit enabled"],
  requireEvidence: ["要求证据", "Evidence required"], defaultRole: ["默认角色", "Default role"],
};

function Parameters({ detail, text }: { detail: unknown; text: ReturnType<typeof useText>["text"] }) {
  const entries = detail && typeof detail === "object" && !Array.isArray(detail)
    ? Object.entries(detail) : detail == null ? [] : [["detail", detail] as const];
  const value = (item: unknown) => {
    if (item == null) return "—";
    if (typeof item === "boolean") return item ? text("是", "Yes") : text("否", "No");
    if (typeof item === "object") return <pre>{JSON.stringify(item, null, 2)}</pre>;
    return String(item);
  };
  return entries.map(([key, item]) => <div key={key}>
    <dt>{Object.hasOwn(fields, key) ? text(...fields[key]) : key}</dt><dd>{value(item)}</dd>
  </div>);
}

export function AuditList({ logs, compact = false }: { logs: AuditEntry[]; compact?: boolean }) {
  const { text, locale } = useText();
  const clock = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-GB", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  return <div className={styles.list}>{logs.map(log => {
    const { by, area, verb } = auditCopy(log, locale);
    const content = <>
      <span className={styles.description}>
        <span className={styles.location}>{log.spaceName || text("未知空间", "Unknown workspace")} · {area}</span>
        <span><strong>{by}</strong> {verb}</span>
      </span>
      <time dateTime={log.createdAt}>{clock.format(new Date(log.createdAt))}</time>
    </>;
    if (compact) return <div className={styles.row} key={log.id}>{content}</div>;
    return <details key={log.id} className={styles.entry}>
      <summary className={styles.row}>{content}<ChevronDown aria-hidden size={18}/></summary>
      <dl className={styles.properties}>
        <div><dt>{text("事件代码", "Event code")}</dt><dd><code>{log.action}</code></dd></div>
        <div><dt>{text("记录 ID", "Event ID")}</dt><dd>{log.id}</dd></div>
        <div><dt>{text("操作人 ID", "Actor ID")}</dt><dd>{log.userId || "—"}</dd></div>
        <div><dt>{text("空间 ID", "Workspace ID")}</dt><dd>{log.spaceId || "—"}</dd></div>
        <Parameters detail={log.detail} text={text}/>
      </dl>
    </details>;
  })}</div>;
}
