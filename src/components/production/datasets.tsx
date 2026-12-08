"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Upload, FileSpreadsheet, FileImage, Trash2 } from "lucide-react";
import { WorkspaceShell } from "@/components/workspace-shell";
import { Dataset, useResource, request, useText, Notice } from "./shared";
import { useActionDialog } from "@/components/action-dialog";
import { RoundedSelect } from "@/components/rounded-select";

export default function ProductionDatasets() {
  const { data, loading, error, refresh } = useResource<{ datasets: Dataset[] }>("/api/datasets");
  const { text, locale } = useText();
  const { ask, confirmation } = useActionDialog();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [uploadFailures, setUploadFailures] = useState<{ filename: string; message: string; index: number }[]>([]);
  const [workbook, setWorkbook] = useState<{ name: string; sheets: string[] } | null>(null);
  const [sheet, setSheet] = useState("");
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
      setNotice(text("正在识别并保存：", "Recognizing and saving: ") + file.name);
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
        const { dataset } = await request<{ dataset: Dataset }>("/api/import", "POST", form);
        if (dataset.status === "PROCESSING") awaitingReview++;
        else completed++;
      }
      catch (problem) { setUploadFailures((previous) => [...previous, { filename: file.name, message: problem instanceof Error ? problem.message : "Import failed", index }]); }
    }
    setNotice(text(`已就绪 ${completed} 份 · 待校对图片 ${awaitingReview} 份`, `${completed} ready · ${awaitingReview} images awaiting review`)); setBusy(false); await refresh();
  };
  const statusLabels: Record<string, string> = { READY: text("已就绪", "Ready"), PROCESSING: text("待校对", "Review pending"), UPLOADING: text("上传中", "Uploading"), ERROR: text("处理失败", "Processing failed") };
  return <WorkspaceShell production active="/datasets" title="" subtitle="">
    <div className="page-toolbar"><div><h2 className="page-heading">{text("你的数据资产", "Your data assets")}</h2><p className="page-muted">{text("CSV / Excel / 图片 · 原文件私有存储 · 自动清洗与字段识别", "CSV / Excel / images · Private original files · Cleaning and field extraction")}</p></div>
      <button className="send-button" disabled={busy} onClick={() => input.current?.click()}><Upload size={14} aria-hidden="true"/>{busy ? text("正在处理…", "Processing…") : text("导入数据", "Import data")}</button>
      <input ref={input} type="file" hidden disabled={busy} multiple accept=".csv,.xlsx,.xls,.png,.jpg,.jpeg,.webp" onChange={(event) => { void upload(event.target.files); event.target.value = ""; }}/>
    </div>
    <Notice error={error} loading={loading}/>{notice && <div className="notice-card" role="status">{notice}</div>}
    {uploadFailures.map(({ filename, message, index }) => <div className="dataset-upload-failure" key={index}><strong>{filename}</strong><Notice error={message}/></div>)}
    <div className="dataset-grid">{data?.datasets.map((item) => <article className="dataset-card" key={item.id}>
      <div className="dataset-card-top"><div className="dataset-type">{item.sourceType === "IMAGE" ? <FileImage size={18}/> : <FileSpreadsheet size={18}/>}</div><span className={`status-badge${item.status === "READY" ? " ready" : ""}`}>{statusLabels[item.status] ?? item.status}</span></div>
      <Link href={`/datasets/${encodeURIComponent(item.id)}`}><h3 title={item.name}>{item.name}</h3><p>{item.description}</p></Link>
      <div className="dataset-meta"><span>{item.rowCount} {text("行", "rows")}</span><span>{item.columnCount} {text("字段", "columns")}</span><span>{item.healthScore ?? 0}%</span></div>
      <div className="progress-track"><div className="progress-fill" style={{ width: `${item.healthScore ?? 0}%` }}/></div>
      <div className="dataset-card-actions">
        {item.status === "PROCESSING" && <Link className="language-button" href={`/datasets/${encodeURIComponent(item.id)}#data-preview`}>{text("校对记录", "Review records")}</Link>}
        <button className="language-button danger-button" aria-label={text(`删除数据集 ${item.name}`, `Delete dataset ${item.name}`)} disabled={busy} onClick={() => ask({
          title: text("删除数据集", "Delete dataset"), subject: item.name, danger: true,
          description: text("会删除源文件和数据记录。引用该数据集的分析与报告将失去原始来源。", "The original file and records will be deleted. Linked analyses and reports will lose their source."),
          button: text("确认删除", "Delete dataset"),
          run: async () => { await request(`/api/datasets/${encodeURIComponent(item.id)}`, "DELETE"); await refresh(); },
        })}><Trash2 size={13}/>{text("删除", "Delete")}</button>
      </div>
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
    {confirmation}
  </WorkspaceShell>;
}
