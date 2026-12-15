export type AuditEntry = {
  id: string; action: string; createdAt: string; actor?: string | null; spaceName?: string | null;
  outcome?: "removed" | "trashed" | "completed" | "opened" | "assignment";
  components?: number; userId?: string; spaceId?: string; detail?: unknown;
};

type Copy = [string, string];
const areas: Record<string, Copy> = {
  canvas: ["图表画布", "Chart canvas"], analysis: ["AI 分析", "AI analysis"],
  dataset: ["数据空间", "Data spaces"], knowledge: ["知识库", "Knowledge base"],
  report: ["报告中心", "Reports"], task: ["行动任务", "Tasks"],
  account: ["账号安全", "Account security"], member: ["成员与邀请", "Members & invites"],
  platform: ["平台管理", "Platform management"], space: ["工作空间管理", "Workspace settings"],
  moderation: ["内容审核", "Content moderation"],
};
const actions: Record<string, Copy> = {
  "canvas.save": ["保存了画布", "saved the canvas"],
  "analysis.create": ["完成了一次分析", "ran an analysis"],
  "analysis.delete": ["删除了已保存的分析", "deleted a saved analysis"],
  "dataset.import": ["导入了数据集", "imported a dataset"],
  "dataset.export": ["导出了 Excel 文件", "exported an Excel file"],
  "dataset.review": ["完成了识别结果校对", "reviewed extracted data"],
  "dataset.delete": ["删除了数据集", "deleted a dataset"],
  "dataset.restore": ["从回收站恢复了数据集", "restored a dataset from trash"],
  "dataset.edit": ["修改了数据集", "edited a dataset"],
  "dataset.rollback": ["回退了数据集版本", "reverted a dataset"],
  "knowledge.create": ["添加了知识资料", "added a reference"],
  "knowledge.update": ["更新了知识资料", "updated a reference"],
  "knowledge.delete": ["删除了知识资料", "deleted a reference"],
  "task.create": ["创建了任务", "created a task"],
  "task.update": ["更新了任务", "updated a task"],
  "member.invite": ["发出了成员邀请", "invited a member"],
  "member.accept": ["接受邀请并加入了空间", "accepted an invitation and joined"],
  "member.update": ["更新了成员权限", "changed a member’s role"],
  "space.settings": ["修改了空间安全策略", "changed workspace policies"],
  "space.create": ["创建了工作空间", "created a workspace"],
  "space.switch": ["切换了工作空间", "switched workspaces"],
  "report.create": ["创建了报告", "created a report"],
  "report.edit": ["保存了报告新版本", "saved a report version"],
  "report.delete": ["删除了报告", "deleted a report"],
  "report.share": ["创建了只读分享链接", "created a read-only link"],
  "report.revoke": ["撤销了只读分享链接", "revoked a read-only link"],
  "report.schedule": ["设置了定时报表", "scheduled a report"],
  "report.unschedule": ["取消了定时报表", "cancelled a report schedule"],
  "report.scheduled": ["自动生成了定时报表", "generated a scheduled report"],
  "account.password": ["修改了密码", "changed their password"],
  "account.bind_phone": ["更新了绑定手机号", "updated their linked phone"],
  "account.bind_email": ["更新了绑定邮箱", "updated their linked email"],
  "account.verify_phone": ["验证了手机号", "verified their phone"],
  "account.2fa.setup": ["开始设置两步验证", "started two-factor setup"],
  "account.2fa.enabled": ["开启了两步验证", "enabled two-factor authentication"],
  "account.disable": ["关闭了两步验证", "disabled two-factor authentication"],
  "account.recovery": ["重新生成了恢复码", "regenerated recovery codes"],
  "account.github.authorize": ["发起了 GitHub 授权", "started GitHub authorization"],
  "account.github.link": ["绑定了 GitHub 账号", "linked GitHub"],
  "account.github.unlink": ["解除了 GitHub 绑定", "unlinked GitHub"],
  "account.github.signin": ["通过 GitHub 登录了账号", "signed in with GitHub"],
  "account.github.register": ["通过 GitHub 注册了账号", "registered with GitHub"],
  "platform.account": ["更新了用户账号设置", "updated a user account"],
  "platform.initial-account.email": ["设置了初始账号邮箱", "configured the initial account email"],
  "platform.space.update": ["修改了工作空间信息", "updated a workspace"],
  "platform.config.site": ["更新了网站信息", "updated site settings"],
  "platform.config.authentication": ["调整了登录或验证设置", "changed authentication settings"],
  "platform.config.ai": ["调整了 AI 服务设置", "changed AI settings"],
  "platform.config.uploads": ["修改了文件上传设置", "changed upload settings"],
  "platform.config.captcha": ["调整了人机验证设置", "changed CAPTCHA settings"],
  "platform.config.moderation": ["修改了内容审核设置", "changed moderation settings"],
  "platform.moderation.decision": ["完成了人工复核", "reviewed a case"],
  "platform.moderation.test": ["测试了审核服务", "tested moderation"],
  "platform.sms.test": ["发送了测试短信", "sent a test SMS"],
  "platform.smtp.test": ["发送了测试邮件", "sent a test email"],
  "platform.ai.test": ["测试了 AI 服务", "tested the AI connection"],
  "moderation.unavailable": ["提交的内容因审核服务不可用转入人工复核", "submitted content queued after a service outage"],
  "moderation.review": ["提交的内容已转入人工复核", "submitted content for manual review"],
  "moderation.block": ["提交的内容被拦截并转入人工复核", "submitted content held for manual review"],
};

export function auditCopy(log: AuditEntry, locale: "zh" | "en") {
  const zh = locale === "zh";
  const t = (cn: string, en: string) => zh ? cn : en;
  const group = log.action.split(".")[0];
  const area = Object.hasOwn(areas, group) ? areas[group][zh ? 0 : 1] : t("其他操作", "Other activity");
  const detail = log.detail && typeof log.detail === "object" && !Array.isArray(log.detail)
    ? log.detail as Record<string, unknown> : {};
  const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  const actor = log.actor || t("未知用户", "Unknown user");
  const by = log.action === "report.scheduled" ? t("系统（由" + actor + "设置）", "System (scheduled by " + actor + ")") : actor;
  let verb = Object.hasOwn(actions, log.action) ? actions[log.action][zh ? 0 : 1] : t("进行了一项操作", "performed an action");
  const n = log.components ?? detail.components;
  const rows = detail.rowCount ?? detail.rows;
  switch (log.action) {
    case "canvas.save":
      if (count(n)) verb += t("（共 " + n + " 张图表）", " (" + n + (n === 1 ? " chart)" : " charts)"));
      break;
    case "dataset.import":
    case "dataset.export":
      if (typeof detail.name === "string" && detail.name) verb += t("「" + detail.name + "」", " “" + detail.name + "”");
      if (count(rows)) verb += t("（" + rows + " 行）", " (" + rows + (rows === 1 ? " row)" : " rows)"));
      break;
    case "dataset.delete":
      if (log.outcome === "trashed" || detail.recoverable === true) verb = t("将数据集移入了回收站", "moved a dataset to trash");
      break;
    case "report.share":
      if (count(detail.days)) verb = t("创建了有效期为 " + detail.days + " 天的只读链接", "created a " + detail.days + "-day read-only link");
      break;
    case "member.update":
      if (log.outcome === "removed" || detail.role === "REMOVED") verb = t("移除了一名成员", "removed a member");
      break;
    case "analysis.create":
      if (detail.parentAnalysisId) verb = t("完成了一次追问分析", "ran a follow-up analysis");
      break;
    case "task.update":
      if (log.outcome === "completed" || detail.status === "DONE") verb = t("将任务标记为已完成", "completed a task");
      else if (log.outcome === "opened" || detail.status === "OPEN") verb = t("将任务设为待办", "marked a task as open");
      else if (log.outcome === "assignment" || "assigneeId" in detail) verb = t("调整了任务负责人", "updated a task assignment");
      break;
    case "platform.moderation.decision":
      if (detail.status === "APPROVED") verb = t("通过了人工复核", "approved a review case");
      if (detail.status === "REJECTED") verb = t("驳回了审核申请", "rejected a review case");
      break;
    case "platform.account":
      if (typeof detail.disabled === "boolean") verb = detail.disabled ? t("停用了用户账号", "disabled an account") : t("启用了用户账号", "enabled an account");
      break;
  }
  return { by, area, verb };
}
