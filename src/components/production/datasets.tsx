"use client";
import StatusPage from "@/components/status-page";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Upload, FileSpreadsheet, FileImage, Trash2 } from "lucide-react";
import { WorkspaceShell } from "@/components/workspace-shell";
import { Dataset, useResource, request, useText, Notice } from "./shared";
import { useActionDialog } from "@/components/action-dialog";
import { RoundedSelect } from "@/components/rounded-select";
import type { DataRow, DatasetProfile, FieldIssue, FieldType } from "@/lib/ai/tools";
import styles from "./import-preview.module.css";

type Preview = {
  preview: { rows: DataRow[]; columns: string[] };
  sourceSheet?: string;
  dictionary: { field: string; type: FieldType }[];
  profile: DatasetProfile & { duplicateRows: number; removedRows: number; outlierCells: number; issues: FieldIssue[] };
};
type PreviewJob = { form: FormData; name: string; initial: Preview; finish: (accepted: boolean) => void };

function ImportPreview({ job }: { job: PreviewJob }) {
  const { text } = useText();
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState(job.initial);
  const [types, setTypes] = useState<Record<string, FieldType>>({});
  const [deduplicate, setDeduplicate] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const revision = useRef(0);
  const { profile, preview } = result;
  const labels = { text: text("文本", "Text"), number: text("数值", "Number"), date: text("日期", "Date") };
  const issueLabels = { missing: text("缺失", "Missing"), invalid: text("格式不符", "Invalid"), outlier: text("疑似异常", "Possible outlier") };
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function update(next: Record<string, FieldType>, remove: boolean) {
    const current = ++revision.current;
    setTypes(next);
    setDeduplicate(remove);
    setPending(true);
    setError("");
    job.form.set("fieldTypes", JSON.stringify(next));
    job.form.set("deduplicate", String(remove));
    try {
      const response = await request<Preview>("/api/data/preview", "POST", job.form);
      if (current === revision.current) setResult(response);
    } catch (problem) {
      if (current === revision.current) setError(problem instanceof Error ? problem.message : text("预览失败", "Preview failed"));
    } finally {
      if (current === revision.current) setPending(false);
    }
  }
  return <dialog className={`factor-dialog ${styles.preview}`} ref={dialog} aria-labelledby="import-preview-title"
    onCancel={(event) => { event.preventDefault(); job.finish(false); }}>
    <h2 id="import-preview-title">{text("导入预览", "Import preview")}</h2>
    <p>{job.name}{result.sourceSheet && " · " + result.sourceSheet}</p>
    <div className={styles.summary} aria-live="polite" aria-busy={pending}>
      <strong>{text("质量评分", "Quality")} {profile.qualityScore}%</strong>
      <span>{profile.rowCount} {text("行", "rows")} · {preview.columns.length} {text("列", "columns")}</span>
      <span>{issueLabels.missing} {profile.missingCells}</span>
      <span>{issueLabels.invalid} {profile.invalidCells}</span>
      <span>{issueLabels.outlier} {profile.outlierCells}</span>
    </div>
    <p>{text("评分按非空且格式正确的单元格占比计算。疑似异常只提示，不删除。百分比按比例计算（12% = 0.12）。", "Quality measures complete, valid cells. Outliers are flagged and kept. Percentages use fractions (12% = 0.12).")}</p>
    {profile.duplicateRows > 0 && <label className={styles.check}>
      <input type="checkbox" checked={deduplicate} onChange={(event) => void update(types, event.target.checked)}/>
      {text(`删除 ${profile.duplicateRows} 行完全重复的数据（默认保留）`, `Remove ${profile.duplicateRows} identical duplicate rows (kept by default)`)}
    </label>}
    {profile.issues.length > 0 && <details className={styles.issues}>
      <summary>{text("查看问题字段和数据行号", "Show affected fields and data row numbers")}</summary>
      <p>{text("行号从导入后的第一条记录算起，每项最多列出 5 行。格式不符的值保留原文，不计入数值统计。", "Rows start at 1 after import. Up to five rows are listed per issue. Unparseable numbers are kept as entered and excluded from numeric totals.")}</p>
      <ul>{profile.issues.map((issue) => <li key={issue.field + ":" + issue.kind}>
        <b>{issue.field}</b> · {issueLabels[issue.kind]} × {issue.count} · {text("行", "Rows")} {issue.rows.join(", ")}{issue.count > issue.rows.length && "…"}
      </li>)}</ul>
    </details>}
    <div className={styles.table} tabIndex={0} role="region" aria-label={text("样例数据", "Sample records")}>
      <table>
        <caption>{text(`前 ${preview.rows.length} 行 · 可调整字段类型`, `First ${preview.rows.length} rows · Adjust field types below`)}</caption>
        <thead><tr><th scope="col">#</th>{result.dictionary.map(({ field, type }) => <th scope="col" key={field}>
          <label>{field}<RoundedSelect aria-label={text(`${field} 的字段类型`, `Type of ${field}`)}
            value={Object.hasOwn(types, field) ? types[field] : ""}
            onChange={(event) => {
              const next = { ...types, [field]: event.target.value as FieldType };
              if (!event.target.value) delete next[field];
              void update(next, deduplicate);
            }}>
            <option value="">{text("自动", "Auto")}{!Object.hasOwn(types, field) && " · " + labels[type]}</option>
            {Object.entries(labels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </RoundedSelect></label>
        </th>)}</tr></thead>
        <tbody>{preview.rows.map((row, index) => <tr key={index}><th scope="row">{index + 1}</th>
          {preview.columns.map((field) => <td key={field}>{row[field] ?? <em>{text("空", "Empty")}</em>}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <Notice error={error}/>
    <div className={styles.actions}>
      <button className="language-button" onClick={() => job.finish(false)}>{text("跳过此文件", "Skip this file")}</button>
      {error ? <button className="send-button" onClick={() => void update(types, deduplicate)}>{text("重试预览", "Retry preview")}</button>
      : <button className="send-button" disabled={pending} onClick={() => job.finish(true)}>{pending ? text("正在更新…", "Updating…") : text("确认导入", "Confirm import")}</button>}
    </div>
  </dialog>;
}

export default function ProductionDatasets() {
  const { data, loading, error, refresh, issue } = useResource<{ datasets: Dataset[]; canEdit?: boolean }>("/api/datasets");
  const { text, locale } = useText();
  const { ask, confirmation } = useActionDialog();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [uploadFailures, setUploadFailures] = useState<{ filename: string; message: string; index: number }[]>([]);
  const [workbook, setWorkbook] = useState<{ name: string; sheets: string[] } | null>(null);
  const [sheet, setSheet] = useState("");
  const [preview, setPreview] = useState<PreviewJob | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const resolveSheet = useRef<((value: string | null) => void) | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (workbook && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [workbook]);
  function finishSheet(selection: string | null) {
    dialog.current?.close();
    setWorkbook(null);
    resolveSheet.current?.(selection);
    resolveSheet.current = null;
  }
  const upload = async (files: FileList | null) => {
    if (!files || busy) return;
    setBusy(true); setUploadFailures([]); let completed = 0;
    let awaitingReview = 0;
    for (const [index, file] of Array.from(files).entries()) {
      setNotice(text("正在读取文件 ", "Reading ") + file.name);
      try {
        const form = new FormData();
        form.set("file", file);
        form.set("locale", locale);
        if (/\.xlsx?$/i.test(file.name)) {
          form.set("inspect", "sheets");
          const { sheets } = await request<{ sheets: string[] }>("/api/import", "POST", form);
          form.delete("inspect");
          if (sheets.length > 1) {
            const selection = await new Promise<string | null>((resolve) => {
              resolveSheet.current = resolve;
              setSheet(sheets[0]);
              setWorkbook({ name: file.name, sheets });
            });
            if (!selection) continue;
            form.set("sheet", selection);
          }
        }
        if (/\.(csv|xlsx?)$/i.test(file.name)) {
          const initial = await request<Preview>("/api/data/preview", "POST", form);
          const accepted = await new Promise<boolean>((resolve) => {
            setPreview({ form, name: file.name, initial, finish: (ok) => { setPreview(null); resolve(ok); } });
          });
          if (!accepted) continue;
        }
        setNotice(text("正在保存 ", "Saving ") + file.name);
        const { dataset } = await request<{ dataset: Dataset }>("/api/import", "POST", form);
        if (dataset.status === "PROCESSING") awaitingReview++;
        else completed++;
      }
      catch (problem) { setUploadFailures((previous) => [...previous, { filename: file.name, message: problem instanceof Error ? problem.message : "Import failed", index }]); }
    }
    setNotice(text(`已就绪 ${completed} 份 · 待校对图片 ${awaitingReview} 份`, `${completed} ready · ${awaitingReview} images awaiting review`)); setBusy(false); await refresh();
  };
  const statusLabels: Record<string, string> = { READY: text("已就绪", "Ready"), PROCESSING: text("待校对", "Review pending"), UPLOADING: text("上传中", "Uploading"), ERROR: text("处理失败", "Processing failed") };
  if (issue != null) return <StatusPage code={issue} retry={refresh}/>;
  return <WorkspaceShell production active="/datasets" title="" subtitle="">
    <div className="page-toolbar"><div><h2 className="page-heading">{text("你的数据资产", "Your data assets")}</h2><p className="page-muted">{text("CSV / Excel / 图片 · 原文件私有存储 · 自动清洗与字段识别", "CSV / Excel / images · Private original files · Cleaning and field extraction")}</p></div>
      {data && data.canEdit !== false && <div className="dataset-list-tools">
      <Link className="language-button" href="/datasets/trash"><Trash2 size={15} aria-hidden="true"/>{text("回收站", "Trash")}</Link>
      <button className="send-button" disabled={busy} onClick={() => input.current?.click()}><Upload size={14} aria-hidden="true"/>{busy ? text("正在处理…", "Processing…") : text("导入数据", "Import data")}</button>
      <input ref={input} type="file" hidden disabled={busy} multiple accept=".csv,.xlsx,.xls,.png,.jpg,.jpeg,.webp" onChange={(event) => { void upload(event.target.files); event.target.value = ""; }}/>
      </div>}
    </div>
    <Notice error={error} loading={loading}/>{notice && <div className="notice-card" role="status">{notice}</div>}
    {uploadFailures.map(({ filename, message, index }) => <div className="dataset-upload-failure" key={index}><strong>{filename}</strong><Notice error={message}/></div>)}
    <div className="dataset-grid">{data?.datasets.map((item) => <article className="dataset-card" key={item.id}>
      <div className="dataset-card-top"><div className="dataset-type">{item.sourceType === "IMAGE" ? <FileImage size={18}/> : <FileSpreadsheet size={18}/>}</div><span className={`status-badge${item.status === "READY" ? " ready" : ""}`}>{statusLabels[item.status] ?? item.status}</span></div>
      <Link href={`/datasets/${encodeURIComponent(item.id)}`}><h3 title={item.name}>{item.name}</h3><p>{item.description}</p></Link>
      <div className="dataset-meta"><span>{item.rowCount} {text("行", "rows")}</span><span>{item.columnCount} {text("字段", "columns")}</span><span>{item.healthScore == null ? "—" : item.healthScore + "%"}</span></div>
      <div className="progress-track" aria-hidden="true">{item.healthScore != null && <div className="progress-fill" style={{ width: Math.min(100, Math.max(0, item.healthScore)) + "%" }}/>}</div>
      {data.canEdit !== false && <div className="dataset-card-actions">
        {item.status === "PROCESSING" && <Link className="language-button" href={`/datasets/${encodeURIComponent(item.id)}#data-preview`}>{text("校对记录", "Review records")}</Link>}
        <button className="language-button danger-button" aria-label={text(`删除数据集 ${item.name}`, `Delete dataset ${item.name}`)} disabled={busy} onClick={() => ask({
          title: text("删除数据集", "Delete dataset"), subject: item.name, danger: true,
          description: text("移入回收站后，相关分析和报告将暂时无法查看来源。恢复后可重新关联。已分享的报告快照需在报告中心单独撤销。", "Move to trash? Source links in analyses and reports will be unavailable until the dataset is restored. Revoke shared report snapshots separately."),
          button: text("确认删除", "Delete dataset"),
          run: async () => { await request(`/api/datasets/${encodeURIComponent(item.id)}`, "DELETE"); await refresh(); },
        })}><Trash2 size={13}/>{text("删除", "Delete")}</button>
      </div>}
    </article>)}</div>
    {data && !data.datasets.length && <div className="panel panel-pad report-empty"><FileSpreadsheet size={32}/><h3>{text("导入第一份数据开始分析", "Import your first dataset")}</h3><p>{text("你的空间当前没有数据；系统不会自动填入演示数据。", "This workspace is empty. Imported files become the evidence for AI analysis.")}</p></div>}
    {workbook && <dialog className="factor-dialog action-dialog" ref={dialog} aria-labelledby="workbook-sheet-title" onCancel={(event) => { event.preventDefault(); finishSheet(null); }}>
      <h2 id="workbook-sheet-title">{text("选择要导入的工作表", "Choose a worksheet to import")}</h2>
      <p className="page-muted">{workbook.name}</p>
      <form onSubmit={(event) => { event.preventDefault(); finishSheet(sheet); }}>
        <label className="auth-label">{text("Excel 工作表", "Excel worksheet")}<RoundedSelect aria-label={text("Excel 工作表", "Excel worksheet")} value={sheet} onChange={(event) => setSheet(event.target.value)}>{workbook.sheets.map((name) => <option key={name}>{name}</option>)}</RoundedSelect></label>
        <div className="action-dialog-buttons"><button className="language-button" type="button" onClick={() => finishSheet(null)}>{text("跳过此文件", "Skip this file")}</button><button className="send-button">{text("导入所选工作表", "Import worksheet")}</button></div>
      </form>
    </dialog>}
    {preview && <ImportPreview job={preview}/>}
    {confirmation}
  </WorkspaceShell>;
}
