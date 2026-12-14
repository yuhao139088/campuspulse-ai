"use client";
import type { AuditEntry } from "@/lib/audit-copy";
import { useSearchParams } from "next/navigation";
import { WorkspaceShell } from "@/components/workspace-shell";
import StatusPage from "@/components/status-page";
import { AuditList } from "./audit-list";
import { useState, type ReactNode } from "react";
import { RoundedSelect } from "@/components/rounded-select";
import { PhoneInput } from "@/components/phone-input";
import { isValidPhone } from "@/lib/phone";
import { ClipboardCheck, Fingerprint, Globe2, ShieldCheck, Mail, Smartphone, Sparkles, Upload, Users, ScrollText, Server } from "lucide-react";
import { useResource, useText, request, Notice } from "./shared";
import { useActionDialog } from "@/components/action-dialog";
import { MeterPanel } from "./meter-panel";
import { ModerationSettings } from "./moderation-settings";
import type { ComponentProps } from "react";
type ConfigValue = Record<string, string | number | boolean>;
type ConfigData = { site: ConfigValue; authentication: ConfigValue; ai: ConfigValue; uploads: ConfigValue; captcha: ConfigValue; moderation?: ComponentProps<typeof ModerationSettings>["initial"]; infrastructure: ConfigValue; logs: AuditEntry[] };
type PlatformData = { userId: string; users: { id: string; name: string; email: string | null; phone: string | null; disabled: boolean; globalRole: string; totpEnabled: boolean }[]; spaces: { id: string; name: string; type: string; _count: { memberships: number; datasets: number; reports: number } }[]; datasets: number; analyses: number; reports: number };
type Field = { key: string; zh: string; en: string; type?: "secret" | "number" | "boolean" | "textarea" | "locale" | "smsProvider"; hint?: string };
const panels: { section: "site" | "authentication" | "ai" | "uploads" | "captcha"; title: [string, string]; description: [string, string]; fields: Field[] }[] = [
  { section: "site", title: ["网站信息", "Website identity"], description: ["修改网站名称、简介和全站公告。", "Manage the site name, description and site-wide announcement."], fields: [{ key: "name", zh: "网站名称", en: "Site name" }, { key: "supportEmail", zh: "联系邮箱", en: "Support email" }, { key: "defaultLocale", zh: "默认语言", en: "Default language", type: "locale" }, { key: "description", zh: "网站简介", en: "Site description", type: "textarea" }, { key: "announcement", zh: "全站公告", en: "Announcement", type: "textarea" }] },
  { section: "authentication", title: ["登录与注册", "Sign-in & registration"], description: ["选择用户可用的登录方式和身份验证策略。系统管理员保留密码登录入口。", "Choose sign-in methods and verification policies. System administrators retain password access."], fields: [{ key: "registrationEnabled", zh: "允许公开注册", en: "Public registration", type: "boolean" }, { key: "passwordLogin", zh: "密码登录", en: "Password sign-in", type: "boolean" }, { key: "phoneLogin", zh: "手机注册与验证码登录", en: "Phone registration & sign-in", type: "boolean" }, { key: "emailVerification", zh: "邮箱注册需要验证码", en: "Verify email on registration", type: "boolean" }, { key: "totpAllowed", zh: "允许用户启用2FA", en: "Allow new 2FA setup", type: "boolean" }, { key: "githubEnabled", zh: "启用 GitHub 授权登录", en: "Enable GitHub sign-in", type: "boolean" }, { key: "githubClientId", zh: "GitHub OAuth Client ID", en: "GitHub OAuth Client ID" }, { key: "githubClientSecret", zh: "GitHub OAuth Client Secret", en: "GitHub OAuth Client Secret", type: "secret" }] },
  { section: "authentication", title: ["邮件服务", "Email delivery"], description: ["使用 SMTP 发送注册、绑定和密码找回验证码。保存后可向测试邮箱发送真实邮件。", "Deliver verification codes over SMTP. Test delivery after saving."], fields: [{ key: "smtpHost", zh: "SMTP服务器", en: "SMTP host" }, { key: "smtpPort", zh: "SMTP端口", en: "SMTP port", type: "number" }, { key: "smtpSecure", zh: "使用TLS直连", en: "Implicit TLS", type: "boolean" }, { key: "smtpUser", zh: "邮箱账号", en: "SMTP username" }, { key: "smtpFrom", zh: "发件邮箱", en: "Sender address" }, { key: "smtpPassword", zh: "SMTP授权码", en: "SMTP authorization code", type: "secret" }] },
  { section: "authentication", title: ["短信服务", "SMS delivery"], description: ["使用阿里云号码认证、互亿无线或自定义HTTPS网关。保存后可验证真实短信发送与校验。", "Use Aliyun PNVS, Ihuyi or a custom HTTPS gateway. Test actual delivery and verification after saving."], fields: [{ key: "smsProvider", zh: "短信供应商", en: "SMS provider", type: "smsProvider" }, { key: "smsAccount", zh: "互亿无线APIID", en: "Ihuyi APIID" },{ key: "smsEnabled", zh: "启用短信服务", en: "Enable SMS delivery", type: "boolean" }, { key: "smsUrl", zh: "短信网关地址", en: "SMS gateway URL" }, { key: "smsToken", zh: "APIKEY / 网关访问令牌", en: "APIKEY / gateway token", type: "secret" }, { key: "smsTemplate", zh: "登录/注册模板", en: "Sign-in / registration template" }, { key: "smsTemplateChange", zh: "修改绑定手机号模板", en: "Change linked phone template" }, { key: "smsTemplateReset", zh: "重置密码模板", en: "Password reset template" }, { key: "smsTemplateBind", zh: "绑定新手机号模板", en: "New phone linking template" }, { key: "smsTemplateVerify", zh: "验证绑定手机号模板", en: "Linked phone verification template" }, { key: "smsSign", zh: "短信签名", en: "Sender signature" }, { key: "smsScheme", zh: "认证场景前缀", en: "Verification scene prefix" }] },
  { section: "captcha", title: ["人机验证", "Human verification"], description: ["发送验证码使用普通验证；注册、登录和找回密码使用无感风险校验。", "Use regular verification for code delivery and invisible risk verification for sign-up, sign-in and recovery."], fields: [{key:"enabled",zh:"启用腾讯人机验证",en:"Enable Tencent verification",type:"boolean"},{key:"normalAppId",zh:"普通验证AppId",en:"Regular verification AppId",type:"number"},{key:"normalSecret",zh:"普通验证应用密钥",en:"Regular app secret",type:"secret"},{key:"invisibleAppId",zh:"无感验证AppId",en:"Invisible verification AppId",type:"number"},{key:"invisibleSecret",zh:"无感验证应用密钥",en:"Invisible app secret",type:"secret"},{key:"secretId",zh:"云API SecretId",en:"Cloud API SecretId",type:"secret"},{key:"secretKey",zh:"云API SecretKey",en:"Cloud API SecretKey",type:"secret"}] },
  { section: "ai", title: ["AI 服务", "AI service"], description: ["分析、报告和图片识别都使用此配置；密钥仅保存在服务器。", "Analysis, reports and image recognition use these settings. Keys remain on the server."], fields: [{ key: "enabled", zh: "启用AI服务", en: "Enable AI", type: "boolean" }, { key: "baseUrl", zh: "API基础地址", en: "API base URL" }, { key: "model", zh: "分析与报告模型", en: "Analysis & report model" }, { key: "visionModel", zh: "图片识别模型", en: "Vision model" }, { key: "fallbackModel", zh: "同服务备用文本模型（可选）", en: "Fallback text model (optional)" },
    { key: "fallbackVision", zh: "同服务备用视觉模型（可选）", en: "Fallback vision model (optional)" },
    { key: "dailyCalls", zh: "每人每天请求上限（0 不限）", en: "Daily attempts per user (0 unlimited)", type: "number" },
    { key: "inputPrice", zh: "输入单价（元 / 百万 Token）", en: "Input CNY / million tokens", type: "number" },
    { key: "outputPrice", zh: "输出单价（元 / 百万 Token）", en: "Output CNY / million tokens", type: "number" },
    { key: "apiKey", zh: "API密钥", en: "API key", type: "secret" }, { key: "timeout", zh: "单次请求超时（秒）", en: "Request timeout (seconds)", type: "number" }] },
  { section: "uploads", title: ["数据导入", "Data imports"], description: ["设置站点资源限制，保护服务稳定。可降低到团队所需的规模。", "Set resource limits to keep the service stable."], fields: [{ key: "datasetLimit", zh: "每人可持有的数据集上限（0 不限）", en: "Datasets per user (0 unlimited)", type: "number" }, { key: "maxMb", zh: "单文件上限（MB，最高20）", en: "File limit (MB, up to 20)", type: "number" }, { key: "maxRows", zh: "行数上限（最高20000）", en: "Row limit (up to 20000)", type: "number" }, { key: "maxColumns", zh: "列数上限（最高150）", en: "Column limit (up to 150)", type: "number" }, { key: "imagesEnabled", zh: "允许图片OCR导入", en: "Allow image OCR imports", type: "boolean" }] },
];
const sectionIds = ["site", "auth", "email", "sms", "captcha", "ai", "uploads", "users", "audit", "moderation"];
const icons = [Globe2, ShieldCheck, Mail, Smartphone, Fingerprint, Sparkles, Upload, Users, ScrollText, ClipboardCheck];
function ConfigForm({ panel, initial, refreshed }: { panel: typeof panels[number]; initial: ConfigValue; refreshed: () => Promise<unknown> }) {
  const { text } = useText();
  const [form, setForm] = useState<ConfigValue>(() => Object.fromEntries(Object.entries(initial).filter(([key]) => !key.endsWith("Configured"))));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [testEmail, setTestEmail] = useState("");
  const [testPhone, setTestPhone] = useState("");
  async function save() { setBusy(true); setFailure(""); setNotice(""); try { await request("/api/platform/config", "PUT", { section: panel.section, value: form }); for (const key of ["apiKey", "smtpPassword", "smsToken", "normalSecret", "invisibleSecret", "secretId", "secretKey", "githubClientSecret"]) if (key in form) setForm((previous) => ({ ...previous, [key]: "" })); await refreshed(); setNotice(text("配置已保存并生效", "Configuration saved and applied")); } catch (problem) { setFailure(String(problem)); } finally { setBusy(false); } }
  async function test(action: "smtp_test" | "sms_test" | "ai_test") { setBusy(true); setFailure(""); try { const result = await request<{ reply?: string }>("/api/platform/config", "POST", { action, ...(action === "smtp_test" ? { email: testEmail } : action === "sms_test" ? { phone: testPhone } : {}) }); setNotice(result.reply || (action === "sms_test" ? text("短信已由供应商接受，请检查手机。", "SMS accepted by the provider. Check the recipient phone.") : text("邮件已由SMTP服务器接受，请检查收件箱。", "SMTP accepted the email. Check the recipient inbox."))); } catch (problem) { setFailure(String(problem)); } finally { setBusy(false); } }
  const visible = panel.fields.filter((field) => !(form.smsProvider !== "gateway" && field.key === "smsUrl") && !(form.smsProvider === "gateway" && field.key === "smsAccount") && !(form.smsProvider !== "aliyun" && ["smsScheme", "smsTemplateChange", "smsTemplateReset", "smsTemplateBind", "smsTemplateVerify"].includes(field.key)));
  const switches = visible.filter(field => field.type === "boolean");
  const fields = [...switches, ...visible.filter(field => field.type !== "boolean")];
  return <section className="system-config-card"><div className="system-section-heading"><h3>{text(...panel.title)}</h3><p>{text(...panel.description)}</p></div><Notice error={failure}/><div className="system-form" data-section={panel.section} data-single-switch={switches.length === 1}>{fields.map((field) => { const label = form.smsProvider === "aliyun" && field.key === "smsAccount" ? "AccessKey ID" : form.smsProvider === "aliyun" && field.key === "smsToken" ? "AccessKey Secret" : text(field.zh, field.en); const value = form[field.key]; return <label className={field.type === "boolean" ? "system-field system-switch" : "system-field"} key={field.key}><span>{label}</span>{field.type === "boolean" ? <input type="checkbox" role="switch" checked={Boolean(value)} onChange={(event) => setForm({ ...form, [field.key]: event.target.checked })}/> : field.type === "smsProvider" ? <RoundedSelect className="auth-input" value={String(value ?? "gateway")} onChange={(event) => setForm({ ...form, smsProvider: event.target.value, ...(event.target.value === "aliyun" ? { smsUrl: "https://dypnsapi.aliyuncs.com", smsTemplate: "100001", smsSign: "恒创联众", smsScheme: form.smsScheme || "CampusPulse" } : event.target.value === "ihuyi" ? { smsUrl: "https://api.ihuyi.com/sms/Submit.json", smsTemplate: "1" } : {}) })}><option value="aliyun">{text("阿里云号码认证", "Aliyun PNVS")}</option><option value="ihuyi">{text("互亿无线（模板验证码）", "Ihuyi (template verification)")}</option><option value="gateway">{text("自定义HTTPS网关", "Custom HTTPS gateway")}</option></RoundedSelect> : field.type === "locale" ? <RoundedSelect className="auth-input" value={String(value)} onChange={(event) => setForm({ ...form, [field.key]: event.target.value })}><option value="zh">中文</option><option value="en">English</option></RoundedSelect> : field.type === "textarea" ? <textarea className="auth-input" rows={3} value={String(value ?? "")} onChange={(event) => setForm({ ...form, [field.key]: event.target.value })}/> : <input className="auth-input" autoComplete={field.type === "secret" ? "new-password" : "off"} type={field.type === "secret" ? "password" : field.type === "number" ? "number" : "text"} value={String(value ?? "")} placeholder={field.type === "secret" ? text("留空保留现有密钥", "Leave blank to keep the current secret") : ""} onChange={(event) => setForm({ ...form, [field.key]: field.type === "number" ? Number(event.target.value) : event.target.value })}/>}</label>; })}</div><div className="system-config-actions"><button className="send-button" disabled={busy} onClick={() => void save()}>{busy ? text("处理中…", "Working…") : text("保存配置", "Save configuration")}</button>{panel.section === "ai" && <button className="language-button" disabled={busy} onClick={() => void test("ai_test")}>{text("测试AI连接", "Test AI connection")}</button>}{panel.title[1] === "Email delivery" && <><input aria-label={text("测试收件邮箱", "Test recipient")} className="auth-input" type="email" value={testEmail} placeholder="you@example.com" onChange={(event) => setTestEmail(event.target.value)}/><button className="language-button" disabled={busy || !testEmail} onClick={() => void test("smtp_test")}>{text("发送测试邮件", "Send test email")}</button></>}{panel.title[1] === "SMS delivery" && <><PhoneInput label={text("测试接收手机号", "Test recipient phone")} value={testPhone} onChange={setTestPhone} allowedCountries={form.smsProvider === "gateway" ? ["CN","HK","MO","TW","US","GB","AU","SG","JP","KR"] : ["CN"]}/><button className="language-button" disabled={busy || !isValidPhone(testPhone)} onClick={() => void test("sms_test")}>{text("发送测试短信", "Send test SMS")}</button></>}</div>{notice && <div className="notice-card" role="status">{notice}</div>}{panel.title[1] === "Sign-in & registration" && <p className="system-hint">{text("暂停新2FA绑定不会关闭已启用的2FA。GitHub 授权登录需在 GitHub OAuth App 中把 Authorization callback URL 填为「站点地址 + /api/auth/callback/github」，Client Secret 只保存在服务器。已启用2FA的账号不支持 GitHub 登录，避免绕过第二步验证；用户可在设置页关联或解绑 GitHub。", "Disabling new 2FA setup keeps existing 2FA active. Set the GitHub OAuth App authorization callback URL to your site address plus /api/auth/callback/github; the client secret stays on the server. Accounts with 2FA cannot use GitHub sign-in because it would bypass the second factor. Users link or unlink GitHub from their settings page.")}</p>}{panel.title[1] === "SMS delivery" && <p className="system-hint">{form.smsProvider === "aliyun" ? text("云端生成6位验证码，有效期10分钟。按注册/登录、换绑、重置密码、新绑定、验证现有手机选择各自模板；每次使用前须核验通过，60秒后可重发。", "Cloud-generated six-digit codes expire in 10 minutes. Templates follow sign-in, change, reset, new linking and existing-phone verification. Verification must pass before use, with a 60-second resend interval.") : form.smsProvider === "ihuyi" ? text("模板1：您的验证码是：【变量】。请不要把验证码泄露给其他人。仅支持中国大陆手机号；供应商code=2才视为已接受。", "Template 1 sends the verification code and a warning not to share it. Mainland China mobiles only; provider code=2 confirms acceptance.") : "POST JSON: phone, code, purpose, template, sign, expiresIn · Authorization: Bearer token"}</p>}</section>;
}
export default function PlatformAdmin() {
  const { text } = useText();
  const { ask, confirmation } = useActionDialog();
  const params = useSearchParams();
  const tab = Math.max(0, sectionIds.indexOf(params.get("section") ?? "site"));
  const usersSection = tab === panels.length;
  const resource = useResource<PlatformData>(usersSection ? "/api/platform" : "");
  const config = useResource<ConfigData>("/api/platform/config");
  function selectSection(index: number) {
    if (index === tab) return;
    window.history.pushState(null, "", "/platform?section=" + sectionIds[index]);
    window.scrollTo(0, 0);
  }
  const sections = [...panels.map((panel) => text(...panel.title)), text("用户与空间", "Users & workspaces"), text("全站审计", "Platform audit"), text("内容审核", "Content moderation")];
  function userAction(subject: string, title: string, values: ConfigValue, description: string, danger = false) {
    ask({ title, subject, description, danger, button: title,
      run: async () => { await request("/api/platform", "PATCH", values); await resource.refresh(); },
    });
  }
  function spaceAction(spaceId: string, name: string, ownerId?: string, owner?: string) {
    ask(ownerId ? {
      title: text("转移空间所有权", "Transfer workspace ownership"), subject: name + " → " + owner, danger: true,
      description: text("新的所有者将获得此空间的管理权限。", "The new owner will gain management access to this workspace."),
      button: text("确认转移", "Transfer ownership"),
      run: async () => { await request("/api/platform/spaces", "PATCH", { spaceId, ownerId }); await resource.refresh(); },
    } : {
      title: text("重命名空间", "Rename workspace"), input: { label: text("空间名称", "Workspace name"), value: name },
      button: text("保存名称", "Save name"),
      run: async (name) => { await request("/api/platform/spaces", "PATCH", { spaceId, name }); await resource.refresh(); },
    });
  }
  let content: ReactNode;
  if (tab === panels.length + 2 && config.data?.moderation) content = <ModerationSettings initial={config.data.moderation} refresh={config.refresh}/>;
  else if (tab < panels.length && config.data) content = <><ConfigForm key={tab} panel={panels[tab]} initial={config.data[panels[tab].section]} refreshed={config.refresh}/>{panels[tab].section === "ai" && <MeterPanel/>}</>;
  else if (tab === panels.length) content = <section className="system-config-card platform-users"><div className="system-section-heading"><h3>{text("用户与空间", "Users & workspaces")}</h3><p>{text("管理平台账号权限、登录会话和所有工作空间。返回管理员空间后，可通过空间选择器进入任意空间。", "Manage platform roles and sessions. Return to Admin space to switch workspaces.")}</p></div><div className="data-table-wrap"><table className="data-table"><thead><tr><th>{text("账号", "Account")}</th><th>{text("全站角色", "Platform role")}</th><th>2FA</th><th>{text("操作", "Actions")}</th></tr></thead><tbody>{resource.data?.users.map((user) => <tr key={user.id}><td><strong>{user.name}</strong><small>{user.email || user.phone}</small></td><td>{user.globalRole === "ADMIN" ? text("系统管理员", "System admin") : text("普通用户", "User")}</td><td><span className="mobile-factor-label">2FA · </span>{user.totpEnabled ? text("已启用", "On") : text("未启用", "Off")}</td><td><div className="system-user-actions"><button disabled={user.id === resource.data?.userId} className={user.disabled ? "language-button" : "language-button danger-button"} onClick={() => userAction(user.email || user.phone || user.name, user.disabled ? text("启用账号", "Enable account") : text("停用账号", "Disable account"), { userId: user.id, disabled: !user.disabled }, user.disabled ? text("该账号可重新登录。", "This account can sign in again.") : text("该账号将被退出并无法登录。", "The account’s sessions will be revoked and sign-in disabled."), !user.disabled)}>{user.disabled ? text("启用", "Enable") : text("停用", "Disable")}</button><button disabled={user.id === resource.data?.userId} className={user.globalRole === "ADMIN" ? "language-button danger-button" : "language-button"} onClick={() => userAction(user.email || user.phone || user.name, user.globalRole === "ADMIN" ? text("移除系统管理员", "Remove system admin") : text("设为系统管理员", "Make system admin"), { userId: user.id, globalRole: user.globalRole === "ADMIN" ? "USER" : "ADMIN" }, text("此操作会更改该账号的全站管理权限。", "This changes the account’s platform-wide administrator access."), true)}>{user.globalRole === "ADMIN" ? text("移除系统管理员", "Remove system admin") : text("设为系统管理员", "Make system admin")}</button><button disabled={user.id === resource.data?.userId} className="language-button danger-button" onClick={() => userAction(user.email || user.phone || user.name, text("撤销登录会话", "Revoke sessions"), { userId: user.id, resetSessions: true }, text("当前会话将失效，账号需要重新登录。", "Active sessions will expire and the account must sign in again."), true)}>{text("撤销登录会话", "Revoke sessions")}</button></div></td></tr>)}</tbody></table></div><h3>{text("工作空间", "Workspaces")}</h3>{resource.data?.spaces.map((space) => <div className="setting-row" key={space.id}><span>{space.name} · {space.type === "PERSONAL" ? text("个人空间", "Personal") : space.type === "ADMIN" ? text("管理空间", "Admin") : text("社团空间", "Club")}</span><button className="language-button" onClick={() => spaceAction(space.id, space.name)}>{text("重命名", "Rename")}</button>{space.type !== "PERSONAL" && <RoundedSelect aria-label={text("转移空间所有者", "Transfer workspace ownership")} className="auth-input" value="" onChange={(event) => { const owner = resource.data?.users.find((item) => item.id === event.target.value); if (owner) spaceAction(space.id, space.name, owner.id, owner.email || owner.phone || owner.name); }}><option value="">{text("转移所有者", "Transfer owner")}</option>{resource.data?.users.filter((user) => !user.disabled).map((user) => <option key={user.id} value={user.id}>{user.name} · {user.email || user.phone}</option>)}</RoundedSelect>}<small>{space._count.memberships} {text("成员", "members")} · {space._count.datasets} {text("数据集", "datasets")}</small></div>)}</section>;
  else if (tab === panels.length + 1) content = <section className="system-config-card"><div className="system-section-heading"><h3>{text("配置与权限审计", "Configuration & access audit")}</h3></div><AuditList logs={config.data?.logs ?? []}/>{config.data && !config.data.logs.length && <p>{text("当前没有操作记录", "No activity yet")}</p>}</section>;
  const issue = config.issue ?? (usersSection ? resource.issue : null);
  if (issue != null) return <StatusPage code={issue} retry={config.issue != null ? config.refresh : resource.refresh}/>;
  const label = text("全站配置分类", "Configuration sections");
  const navigation = <>
    <div className="nav-label">{text("平台管理", "Platform management")}</div>
    <nav className="nav-list system-console-nav" aria-label={label}>
      {sections.map((name, index) => {
        const Icon = icons[index];
        return <button type="button" key={sectionIds[index]} className={"nav-item" + (tab === index ? " active" : "")}
          aria-current={tab === index ? "page" : undefined} onClick={() => selectSection(index)}>
          <Icon size={18} aria-hidden/><span>{name}</span>
        </button>;
      })}
    </nav>
  </>;
  return <WorkspaceShell production active="/platform" title="" subtitle="" platformNav={navigation}>
    <div className="platform-picker">
      <RoundedSelect aria-label={label} value={tab} onChange={event => selectSection(Number(event.target.value))}>
        {sections.map((name, index) => <option key={sectionIds[index]} value={index}>{name}</option>)}
      </RoundedSelect>
    </div>
    <Notice error={config.error || (usersSection ? resource.error : "")} loading={config.loading || (usersSection && resource.loading)}/>
    <div className="system-console-content">
      {content}
      {tab === 0 && <aside className="system-infrastructure">
        <Server size={18}/><span>{text("数据库与文件存储", "Database & file storage")} · PostgreSQL / S3</span>
        <small>{text("服务凭据由部署环境管理。更换基础设施需迁移现有数据。", "Infrastructure credentials are managed by deployment. Moving services requires migrating existing data.")}</small>
      </aside>}
    </div>
    {confirmation}
  </WorkspaceShell>;
}
