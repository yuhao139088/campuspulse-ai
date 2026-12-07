"use client";
import { useState } from "react";
import { Notice, request, useText } from "./shared";
import { RoundedSelect } from "@/components/rounded-select";
import { ModerationQueue } from "./moderation-queue";

type Settings = {
  enabled: boolean; provider: "ai" | "gateway"; endpoint: string; timeout: number; failClosed: boolean;
  aiText: boolean; savedText: boolean; imageText: boolean; imageFile: boolean; moderationTokenConfigured: boolean;
};

export function ModerationSettings({ initial, refresh }: { initial: Settings; refresh: () => Promise<unknown> }) {
  const { text } = useText();
  const [settings, setSettings] = useState(initial);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const switches = [
    ["enabled", "启用内容审核", "Enable content moderation"],
    ["aiText", "分析问题、报告生成要求和 AI 结果", "Analysis questions, report prompts and AI results"],
    ["savedText", "报告编辑、知识资料与任务", "Report edits, references and tasks"],
    ["imageText", "图片识别文本与校对内容", "Extracted and corrected image text"],
    ["imageFile", "上传原图（最高 5 MB）", "Original images (up to 5 MB)"],
    ["failClosed", "审核服务故障时暂停所选操作", "Pause selected operations if moderation is unavailable"],
  ] as const;

  async function apply(test = false) {
    setBusy(true); setFailure(""); setNotice("");
    try {
      if (test) {
        const result = await request<{ decision: "allow" | "block" | "review" }>("/api/platform/config", "POST", { action: "moderation_test" });
        const labels = { allow: text("通过", "Allow"), block: text("拦截", "Block"), review: text("需复核", "Review") };
        setNotice(text("已连接，测试结果为", "Connected. Sample verdict") + " · " + labels[result.decision]);
      } else {
        const { endpoint, provider, enabled, timeout, failClosed, aiText, savedText, imageText, imageFile } = settings;
        await request("/api/platform/config", "PUT", { section: "moderation", value: { endpoint, provider, enabled, timeout, failClosed, aiText, savedText, imageText, imageFile, moderationToken: token } });
        setToken("");
        await refresh();
        setNotice(text("审核配置已保存", "Moderation settings saved"));
      }
    } catch (error) { setFailure(error instanceof Error ? error.message : text("审核配置请求失败", "Moderation request failed")); }
    finally { setBusy(false); }
  }

  return <div className="moderation-stack"><section className="system-config-card">
    <div className="system-section-heading"><h3>{text("内容审核", "Content moderation")}</h3><p>{text("所选内容会发送给配置的审核服务。可疑内容生成编号，由管理员判定。", "Enabled scopes are shared with the configured service. Flagged content receives a case number for manual review.")}</p></div>
    <Notice error={failure}/>
    <form onSubmit={(event) => { event.preventDefault(); void apply(); }}>
      <fieldset className="system-form" disabled={busy}>
        <label className="system-field"><span>{text("审核服务", "Review service")}</span><RoundedSelect className="auth-input" value={settings.provider} onChange={(event) => setSettings({ ...settings, provider: event.target.value as Settings["provider"] })}><option value="ai">{text("使用站点 AI", "Use configured site AI")}</option><option value="gateway">{text("第三方 HTTPS 网关", "Third-party HTTPS gateway")}</option></RoundedSelect></label>
        {settings.provider === "gateway" && <>
          <label className="system-field"><span>{text("审核网关完整地址", "Moderation gateway URL")}</span><input className="auth-input" type="url" value={settings.endpoint} onChange={(event) => setSettings({ ...settings, endpoint: event.target.value })}/></label>
          <label className="system-field"><span>{text("访问令牌", "Access token")}</span><input className="auth-input" type="password" autoComplete="new-password" placeholder={initial.moderationTokenConfigured && initial.endpoint === settings.endpoint ? text("已配置，留空保留", "Configured; leave blank to keep") : ""} value={token} onChange={(event) => setToken(event.target.value)}/></label>
        </>}
        <label className="system-field"><span>{text("单次超时（秒）", "Timeout in seconds")}</span><input className="auth-input" type="number" min={2} max={20} value={settings.timeout} onChange={(event) => setSettings({ ...settings, timeout: Number(event.target.value) })}/></label>
        {switches.map(([key, zh, en]) => <label className="system-field system-switch" key={key}><span>{text(zh, en)}</span><input type="checkbox" role="switch" checked={settings[key]} onChange={(event) => setSettings({ ...settings, [key]: event.target.checked })}/></label>)}
      </fieldset>
      <div className="system-config-actions"><button className="send-button" disabled={busy}>{text("保存配置", "Save configuration")}</button><button type="button" className="language-button" disabled={busy || settings.provider !== initial.provider || (initial.provider === "gateway" && (!initial.endpoint || settings.endpoint !== initial.endpoint || Boolean(token)))} onClick={() => void apply(true)}>{text("测试审核连接", "Test moderation connection")}</button></div>
    </form>
    {notice && <div className="notice-card" role="status">{notice}</div>}
  </section><ModerationQueue/></div>;
}
