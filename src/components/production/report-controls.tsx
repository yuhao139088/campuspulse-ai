"use client";
import { RoundedSelect } from "@/components/rounded-select";
import { datasetLink, dataRowLink } from "@/lib/evidence-link";
import { useActionDialog } from "@/components/action-dialog";
import { useState } from "react";
import type { Config } from "@/lib/reports/periodic";
import { standardTemplate, type ReportTemplate } from "@/lib/reports/template";
import { Notice, request, useResource, useText } from "./shared";
import { ReportMarkdown } from "./report-markdown";
import css from "./report-controls.module.css";

type Perform = (work: () => Promise<void>) => Promise<void>;

export function TemplateControls({ value, update }: { value: ReportTemplate; update: (next: ReportTemplate) => void }) {
  const { text } = useText();
  const labels = { question: text("复盘问题", "Question"), actions: text("后续行动", "Actions"), references: text("参考资料", "References") };
  return <details className={css.box}>
    <summary>{text("定制报告模板", "Report template")} · {text("每组行号上限", "Row limit")} {value.rows}</summary>
    <p>{text("模板随新报告保存。打开报告即可沿用，未保存的来源行号无法补回。", "New reports save this template for reuse. Missing source row numbers cannot be restored.")}</p>
    <div className={css.grid}>
      <label>{text("结果小标题", "Summary heading")}<input maxLength={60} value={value.heading} onChange={e => update({ ...value, heading: e.target.value })}/></label>
      <label>{text("证据行数", "Evidence rows")}<RoundedSelect aria-label={text("证据行数", "Evidence rows")} value={value.rows} onChange={e => update({ ...value, rows: Number(e.target.value) as ReportTemplate["rows"] })}>{[10,50,100].map(n => <option key={n}>{n}</option>)}</RoundedSelect></label>
    </div>
    <label>{text("开场语", "Introduction")}<input maxLength={500} value={value.introduction} onChange={e => update({ ...value, introduction: e.target.value })}/></label>
    <div className={css.row}>
      {(Object.keys(labels) as (keyof typeof labels)[]).map(key => <label key={key}><input type="checkbox" checked={value[key]} onChange={e => update({ ...value, [key]: e.target.checked })}/>{labels[key]}</label>)}
      <button className="language-button" onClick={() => update(standardTemplate)}>{text("恢复默认", "Reset template")}</button>
    </div>
  </details>;
}

type Schedule = { id: string; datasetId: string; config: Config; nextRun: string; lastError?: string };
export function Schedules({ datasetId, title, template, busy, perform }: {
  datasetId: string; title: string; template: ReportTemplate; busy: boolean; perform: Perform;
}) {
  const { text, locale } = useText();
  const { ask, confirmation } = useActionDialog();
  const endpoint = "/api/reports/schedules";
  const list = useResource<{ schedules: Schedule[] }>(endpoint);
  const [opened, setOpened] = useState(false);
  const fields = useResource<{ fields: string[] }>(datasetId && opened ? endpoint + "?dataset=" + encodeURIComponent(datasetId) : "");
  const [date, setDate] = useState("");
  const [metric, setMetric] = useState("");
  const [cadence, setCadence] = useState("weekly");
  const label = (value: string) => value === "weekly" ? text("周报", "Weekly") : text("月报", "Monthly");
  return <details className={css.box} onToggle={e => setOpened(e.currentTarget.open)}>
    <summary>{text("定时报表", "Scheduled reports")} · {list.data?.schedules.length ?? 0}</summary>
    <p>{text("每周一或每月 1 日北京时间 08:00 起，按所选日期列统计上一完整周期。沿用当前标题、语言和模板，结果保存在报告列表。", "From 08:00 Shanghai time on Mondays or the first of each month, summarize the previous full period by date column. Reports use this title, language and template and appear in the list.")}</p>
    {confirmation}
    <Notice error={list.error || fields.error} loading={list.loading || fields.loading}/>
    {list.data?.schedules.map(job => <div className={css.row} key={job.id}>
      <span>{job.config.title} · <a href={datasetLink(job.datasetId)}>{text("查看来源", "View source")}</a> · {label(job.config.cadence)} · {job.config.date} {job.config.metric} · {new Date(job.nextRun).toLocaleString(locale, { timeZone: "Asia/Shanghai" })} UTC+8</span>
      {job.lastError && <span role="status">{text("生成失败，自动重试，请检查字段或审核状态", "Retry pending. Check fields or moderation")} {job.lastError.startsWith("CP-") ? job.lastError : ""}</span>}
      <button className="language-button" disabled={busy} onClick={() => ask({
        title: text("取消定时报表？", "Cancel schedule?"), subject: job.config.title, danger: true,
        description: text("停止生成后续报表，保留已有报告。", "Future runs will stop. Existing reports will be kept."),
        button: text("取消计划", "Cancel schedule"),
        run: () => perform(async () => { await request(endpoint, "DELETE", { id: job.id }); await list.refresh(); }),
      })}>{text("取消计划", "Cancel schedule")}</button>
    </div>)}
    {!datasetId ? <p>{text("请选择数据集", "Select a dataset")}</p> : <>
      <div className={css.grid}>
        <label>{text("频率", "Frequency")}<RoundedSelect aria-label={text("频率", "Frequency")} value={cadence} onChange={e => setCadence(e.target.value)}>
          <option value="weekly">{label("weekly")}</option><option value="monthly">{label("monthly")}</option>
        </RoundedSelect></label>
        <label>{text("日期列", "Date column")}<RoundedSelect aria-label={text("日期列", "Date column")} value={date} onChange={e => setDate(e.target.value)}>
          <option value="">{text("请选择", "Choose")}</option>{fields.data?.fields.map(f => <option key={f}>{f}</option>)}
        </RoundedSelect></label>
        <label>{text("合计指标", "Sum column")}<RoundedSelect aria-label={text("合计指标", "Sum column")} value={metric} onChange={e => setMetric(e.target.value)}>
          <option value="">{text("仅统计行数", "Row count only")}</option>{fields.data?.fields.filter(f => f !== date).map(f => <option key={f}>{f}</option>)}
        </RoundedSelect></label>
      </div>
      {title.trim().length > 80 && <p>{text("计划标题限 80 字", "Schedule title limited to 80 characters")}</p>}
      <button className="language-button" disabled={busy || !date || date === metric || !title.trim() || title.trim().length > 80} onClick={() => void perform(async () => {
        await request(endpoint, "POST", { datasetId, config: { title, locale, template, cadence, date, metric } }); await list.refresh();
      })}>{text("添加计划", "Add schedule")}</button>
    </>}
  </details>;
}

export function ShareControls({ id, busy, perform, dirty }: { id: string; busy: boolean; perform: Perform; dirty: boolean }) {
  const { text, locale } = useText();
  const { ask, confirmation } = useActionDialog();
  const endpoint = "/api/reports/" + encodeURIComponent(id) + "/share";
  const [opened, setOpened] = useState(false);
  const state = useResource<{ preview: string; expiresAt?: string }>(opened ? endpoint : "");
  const [days, setDays] = useState(7);
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const active = state.data?.expiresAt;
  return <details className={css.box} onToggle={e => setOpened(e.currentTarget.open)}>
    <summary>{text("只读分享", "Read-only sharing")}</summary>
    {confirmation}
    <Notice error={state.error} loading={state.loading}/>
    {active && <div className={css.row}>
      {text("现有链接到期时间", "Current link expires")} {new Date(active).toLocaleString(locale)}
      <button className="language-button" disabled={busy} onClick={() => ask({
        title: text("撤销只读链接？", "Revoke read-only link?"), danger: true,
        description: text("所有使用此链接的人将无法再打开报告。", "Anyone using this link will lose access to the report."),
        button: text("撤销链接", "Revoke link"),
        run: () => perform(async () => { await request(endpoint, "DELETE"); setLink(""); await state.refresh(); }),
      })}>{text("撤销链接", "Revoke link")}</button>
    </div>}
    {link && <div className={css.row}>
      <input aria-label={text("只读链接", "Read-only URL")} readOnly value={link} onFocus={e => e.target.select()}/>
      <button className="language-button" onClick={() => void perform(async () => { await navigator.clipboard.writeText(link); setCopied(true); })}>{copied ? text("已复制", "Copied") : text("复制链接", "Copy link")}</button>
    </div>}
    <p>{text("持链接者可查看下方报告快照。已自动遮盖常见标识，请逐行检查姓名及敏感内容。新链接替换旧链接，后续编辑不会同步。请立即复制保存链接。", "Anyone with the link can view this snapshot. Common identifiers are masked. Check names and sensitive details before sharing. A new link replaces the old one. Edits do not sync. Copy the link now.")}</p>
    {dirty ? <p>{text("请先保存版本", "Save this version first")}</p> : state.data?.preview && <>
      <div className={css.preview}><ReportMarkdown markdown={state.data.preview}/></div>
      <div className={css.shareActions}>
        <label>{text("有效期", "Expires in")}<RoundedSelect className="language-button" aria-label={text("有效期", "Expires in")} value={days} onChange={e => setDays(Number(e.target.value))}>
          {[1,7,30].map(d => <option key={d} value={d}>{d}{text(" 天", d === 1 ? " day" : " days")}</option>)}
        </RoundedSelect></label>
        <button disabled={busy || state.loading || !!state.error} className="language-button" onClick={() => void perform(async () => {
          const { path } = await request<{ path: string }>(endpoint, "POST", { days, confirmed: state.data?.preview });
          setLink(location.origin + path); setCopied(false); await state.refresh();
        })}>{text("确认预览并创建链接", "Confirm preview and create link")}</button>
      </div>
    </>}
  </details>;
}

export function EvidenceBrowser({ id }: { id: string }) {
  const { text } = useText();
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState(0);
  const [page, setPage] = useState(0);
  const url = open ? `/api/reports/${encodeURIComponent(id)}/evidence?group=${group}&page=${page}` : "";
  const resource = useResource<{ groups: string[]; datasetId: string; version?: number; stored: number; count: number; rows: number[] }>(url);
  const data = resource.url === url && !resource.error ? resource.data : null;
  return <details className={css.box} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{text("来源行号", "Browse source rows")}</summary>
    <Notice error={resource.error} loading={resource.loading}/>
    {data && (!data.groups.length ? text("没有可展开的行号", "No row evidence available") : <>
      <label>{text("来源指标", "Source metric")}<RoundedSelect aria-label={text("来源指标", "Source metric")} value={group} onChange={e => { setGroup(Number(e.target.value)); setPage(0); }}>
        {data.groups.map((label, i) => <option value={i} key={i}>{i + 1} · {label}</option>)}
      </RoundedSelect></label>
      <p>{text("已存行号", "Stored rows")} {data.stored}/{data.count} {data.stored < data.count && text(" · 来源已截断", " · Source truncated")}</p>
      <div className={css.row}>{data.rows.map(n => <a className="language-button" key={n} href={dataRowLink(datasetLink(data.datasetId,data.version),n)}>{n}</a>)}</div>
      <div className={css.row}>
        <button className="language-button" disabled={!page} onClick={() => setPage(page - 1)}>{text("上一页", "Previous")}</button>
        {page + 1} / {Math.max(1, Math.ceil(data.stored / 50))}
        <button className="language-button" disabled={(page+1)*50 >= data.stored} onClick={() => setPage(page + 1)}>{text("下一页", "Next")}</button>
      </div>
    </>)}
  </details>;
}
