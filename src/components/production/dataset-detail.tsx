"use client";
import StatusPage from "@/components/status-page";
import { RoundedSelect } from "@/components/rounded-select";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { FieldIssue } from "@/lib/ai/tools";
import styles from "./dataset-management.module.css";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { WorkspaceShell } from "@/components/workspace-shell";
import { useResource, useText, Notice, Dataset, request } from "./shared";
import { useActionDialog } from "@/components/action-dialog";

function cellText(value: unknown) {
  return value === null || value === undefined ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value);
}

const pageSize = 50;
type CellEdit = { row: number; field: string; value: string };

type Detail = {
  dataset: Dataset; page?: { number: number; size: number; total: number };
  version: number; latest: number; canEdit: boolean;
  versions: { version: number; rowCount: number; updatedAt: string }[];
};

export default function DatasetDetail({ id }: { id: string }) {
  return <Suspense><DatasetQuery id={id}/></Suspense>;
}

function DatasetQuery({ id }: { id: string }) {
  const params = useSearchParams();
  const row = Number(params.get("row"));
  const version = params.get("version");
  return <DatasetView key={JSON.stringify([id, row, version])} id={id} versionParam={version}
    row={Number.isSafeInteger(row) && row > 0 && row <= 1000000 ? row : 0}/>;
}

function DatasetView({ id, row, versionParam }: { id: string; row: number; versionParam: string | null }) {
  const router = useRouter();
  const path = "/datasets/" + encodeURIComponent(id);
  const source = `/api/datasets/${encodeURIComponent(id)}`;
  const [page, setPage] = useState(row ? Math.floor((row - 1) / pageSize) : 0);
  const [base, setBase] = useState<number | null>(null);
  const query = versionParam !== null ? "&version=" + encodeURIComponent(versionParam) : "";
  const { data, error, loading, refresh, issue } = useResource<Detail>(source + "?page=" + (page + 1) + query);
  const { text, locale } = useText();
  const { ask, confirmation } = useActionDialog();
  const [failure, setFailure] = useState("");
  const [focusRow, setTargetRow] = useState(row);
  const ambiguous = Boolean(row && versionParam === null && (data?.latest ?? 1) > 1);
  const targetRow = ambiguous && focusRow === row ? 0 : focusRow;
  const [edits, setEdits] = useState<Record<string, CellEdit>>({});
  const [removed, setRemoved] = useState<number[]>([]);
  const [added, setAdded] = useState<{ key: string; values: Record<string, string> }[]>([]);
  const [busy, setBusy] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const dataset = data?.dataset.id === id ? data.dataset : undefined;
  const document = dataset?.evidence?.find((item) => item.kind === "TABLE" || item.kind === "OCR")?.content ?? dataset?.evidence?.[0]?.content;
  const rows = document?.rows ?? [];
  const columns = document?.columns ?? [];
  const rowCount = data?.page?.total ?? rows.length;
  const pages = Math.max(1, Math.ceil(rowCount / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const visibleRows = data?.page ? (data.page.number === currentPage + 1 ? rows : []) : rows.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const awaitingReview = dataset?.status === "PROCESSING" && dataset.sourceType === "IMAGE";

  const version = data?.version ?? 1;
  const latest = data?.latest ?? version;
  const historical = version !== latest;
  const stale = base !== null && base !== latest;
  const ready = dataset?.status === "READY";
  const editing = Boolean(data?.canEdit && (awaitingReview || (base !== null && !stale && !historical)));
  const dirty = Boolean(added.length || removed.length || Object.keys(edits).length);
  const issues = (document?.profile as { issues?: FieldIssue[] } | undefined)?.issues ?? [];
  const issueName = { invalid: text("格式异常", "Invalid"), missing: text("缺失", "Missing"), outlier: text("异常值", "Outlier") };
  const clearDraft = () => { setAdded([]); setRemoved([]); setEdits({}); setFailure(""); setBase(null); };
  function revisionPath(n: number) {
    return path + "?version=" + n + (row ? "&row=" + row + "#data-preview" : "");
  }

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (!rows.length || !targetRow || targetRow > rowCount || Math.floor((targetRow - 1) / pageSize) !== currentPage || (data?.page && data.page.number !== currentPage + 1)) return;
    documentScroll(targetRow);
  }, [rows.length, targetRow, rowCount, currentPage, data?.page]);

  async function saveRows() {
    if (!editing || busy || loading || (!rowCount && !added.length)) return;
    setBusy(true);
    setFailure("");
    try {
      await request(source, awaitingReview ? "PATCH" : "PUT", { ...(awaitingReview ? {} : { action: "edit", version: base }), edits: Object.values(edits).filter((item) => !removed.includes(item.row)), ...(removed.length ? { removed } : {}), ...(added.length ? { added: added.map(({ values }) => values) } : {}) });
      clearDraft();
      if (versionParam !== null && !awaitingReview) router.replace(path);
      else await refresh();
    } catch (problem) { setFailure(problem instanceof Error ? problem.message : text("无法保存", "Could not save")); }
    finally { setBusy(false); }
  }

  if (issue != null) return <StatusPage code={issue} retry={refresh}/>;
  return <WorkspaceShell production active="/datasets" title="" subtitle="">
    <Notice error={failure || error} loading={loading}/>
    {dataset && <>
      <div className="detail-hero panel panel-pad">
        <div><h2 className="page-heading">{dataset.name}</h2><p className="page-muted">{dataset.description}</p>{document?.sourceSheet && <p className="page-muted">{text("Excel 工作表", "Excel worksheet")} · {document.sourceSheet}</p>}</div>
        <div className="detail-actions">
          {ready && !historical && !dirty && <Link className="send-button" href={`/analysis?dataset=${encodeURIComponent(id)}`}>{text("分析此数据集", "Analyze dataset")}</Link>}
          <a className="language-button" href={`${source}/download`}>{text("下载原文件", "Download original")}</a>
        </div>
      </div>
      {ready && <section className={styles.box + " panel panel-pad"}>
        <div className={styles.controls}>
          <strong>{text("版本", "Version")} v{version}</strong>
          <RoundedSelect aria-label={text("查看版本", "View version")} disabled={busy || loading || base !== null}
            value={ambiguous ? "" : version} onChange={event => router.push(revisionPath(Number(event.target.value)))}>
            {ambiguous && <option disabled value="">{text("请选择证据版本", "Select evidence version")}</option>}
            <option value={latest}>v{latest} · {text("最新版", "Latest")}</option>
            {data?.versions?.map(item => <option key={item.version} value={item.version}>
              v{item.version} · {item.rowCount} {text("行", "rows")} · {new Date(item.updatedAt).toLocaleString(locale)}
            </option>)}
          </RoundedSelect>
          {historical && base === null && data?.canEdit && <button className="language-button" disabled={loading || busy}
            onClick={() => ask({ title: text("回滚数据集", "Roll back dataset"), subject: dataset.name + " · v" + version,
              description: text("以所选版本生成新版本。当前版本和历史证据将保留。", "Create a new revision from this version and keep all earlier evidence."),
              button: text("确认回滚", "Roll back"), run: async () => {
                await request(source, "PUT", { action: "rollback", version: latest, target: version });
                router.replace(path);
              } })}>{text("回滚到此版本", "Restore this version")}</button>}
          {!dirty && <a className="language-button" href={source + "/excel?version=" + version}>{text("导出清洗 Excel", "Export cleaned Excel")}</a>}
        </div>
        {historical && <p className="page-muted">{text("正在查看历史证据。切换到最新版后可编辑和分析。", "Viewing historical evidence. Switch to the latest version to edit or analyze.")}</p>}
        {ambiguous && <p role="alert" className="notice-card">{text("该行链接未标明版本。请核对原分析时间，选择版本后再定位行号。", "This row link has no version. Check the analysis date and choose a version to locate its row.")}</p>}
      </section>}
      <div className="grid grid-4">{[[text("记录数", "Rows"), dataset.rowCount], [text("字段数", "Columns"), dataset.columnCount], [text("质量评分", "Quality"), dataset.healthScore == null ? "—" : `${dataset.healthScore}%`], [text("导入时移除重复行", "Duplicates removed at import"), document?.duplicates ?? 0]].map(([label, value]) =>
        <div className="panel panel-pad" key={label}><span className="metric-label">{label}</span><strong className="detail-value">{value}</strong></div>)}</div>
      <section className="panel panel-pad" style={{ marginTop: 20 }}><h3>{text("字段字典与质量检查", "Data dictionary & quality")}</h3>
        {document?.dictionary?.map((field) => <div className="field-row" key={field.field}><div><strong>{field.field}</strong><small>{field.meaning} · {field.type}</small></div></div>)}
        <p className="page-muted">{text("缺失值总数", "Missing cells")} · {document?.profile?.missingCells ?? 0}</p>
        {issues.map(issue => <div key={JSON.stringify([issue.field, issue.kind])} className={styles.controls}>
          <span>{issue.field} · {issueName[issue.kind]} ({issue.count})</span>
          {issue.rows.map(n => <button className="language-button" key={n} disabled={busy} onClick={() => {
            setTargetRow(n); setPage(Math.floor((n - 1) / pageSize)); documentScroll(n);
          }}>{text("第 " + n + " 行", "Row " + n)}</button>)}
        </div>)}
      </section>
      {document?.ocr && <details className="panel panel-pad" style={{ marginTop: 20 }} open={awaitingReview || undefined}>
        <summary>OCR · {document.ocr.model}</summary><p className="page-muted">{document.ocr.method}</p><pre className="source-text">{document.ocr.text}</pre>
      </details>}
      <section id="data-preview" className={"panel panel-pad " + styles.preview} style={{ marginTop: 20 }} aria-busy={loading || busy}>
        <div className="section-heading data-preview-heading">
          <h3>{awaitingReview ? text("校对识别结果", "Review extracted data") : text("数据预览", "Data preview")}</h3>
          <button className="language-button" type="button" disabled={loading || busy} onClick={() => void refresh()}><RefreshCw size={15} aria-hidden="true"/>{text("刷新数据", "Refresh data")}</button>
        </div>
        {ready && ((data?.canEdit && !historical) || base !== null) && <div className={styles.controls}>
          {base === null ? <button className="send-button" disabled={loading || busy} onClick={() => setBase(version)}>{text("编辑与追加", "Edit and append")}</button> : <>
            <button className="language-button" disabled={busy} onClick={() => dirty ? ask({
              title: text("放弃本次修改", "Discard changes"), subject: dataset.name,
              button: text("放弃修改", "Discard"), danger: true, run: clearDraft,
            }) : clearDraft()}>{text("取消编辑", "Cancel editing")}</button>
            <span className="page-muted">{text("已改动单元格", "Changed cells")} · {Object.keys(edits).length}</span>
          </>}
        </div>}
        {stale && <p role="alert" className="notice-card">{text("其他人已保存新版。请取消编辑并刷新后重试。", "A newer version was saved. Cancel editing and refresh before retrying.")}</p>}
        {awaitingReview && <p className="notice-card">{document?.ocr?.method?.endsWith("-manual") ? text("已保存识别文本。请先对照原图整理。如需对字段做数值统计，请整理为带列名的表格再导入。", "Extracted text is available for review. To compute statistics by field, organize it into a table with column headers and import that table.") : text("请对照原图和识别文本修正单元格，确认后即可分析。", "Compare the cells with the original image and extracted text, then confirm to enable analysis.")}</p>}
        {awaitingReview && <><button className="language-button" type="button" aria-expanded={showOriginal} onClick={() => setShowOriginal(!showOriginal)}>{showOriginal ? text("收起原图", "Hide original image") : text("查看原图", "Show original image")}</button>
          {showOriginal && <a className="review-original" href={`${source}/download?preview=1`} target="_blank" rel="noreferrer">
            <picture><img src={`${source}/download?preview=1`} alt={text("用于校对的原始图片", "Original image for review")}/></picture>
          </a>}</>}
        {targetRow > rowCount && <p className="notice-card">{text("这份数据已没有所引用的行。", "The referenced row is no longer available.")}</p>}
        <div className="data-table-wrap"><table className="data-table">
          <thead><tr><th scope="col">{text("行号", "Row")}</th>{columns.map((name) => <th scope="col" key={name}>{name}</th>)}{editing && <th scope="col">{text("操作", "Actions")}</th>}</tr></thead>
          <tbody>{visibleRows.map((row, index) => {
            const rowIndex = currentPage * pageSize + index;
            const removedRow = removed.includes(rowIndex);
            return <tr key={rowIndex} className={removedRow ? "review-removed" : undefined} id={`source-row-${rowIndex + 1}`} tabIndex={rowIndex + 1 === targetRow ? -1 : undefined} aria-current={rowIndex + 1 === targetRow ? "true" : undefined}>
              <th scope="row">{rowIndex + 1}</th>{columns.map((field, column) => {
                const key = `${rowIndex}-${column}`;
                return <td key={field}>{editing ? <><input className="auth-input review-cell-input" maxLength={500} aria-label={text(`第 ${rowIndex + 1} 行 ${field}`, `Row ${rowIndex + 1} ${field}`)} value={edits[key]?.value ?? (row[field] == null ? "" : cellText(row[field]))} disabled={busy || removedRow} onChange={(event) => {
                  const value = event.target.value;
                  setEdits(existing => {
                    const next = { ...existing };
                    if (value === String(row[field] ?? "")) delete next[key];
                    else next[key] = { row: rowIndex, field, value };
                    return next;
                  });
                }}/>{edits[key] && <small className="page-muted review-before">{text("原值", "Original")} · {cellText(row[field])}</small>}</> : cellText(row[field])}</td>;
              })}
              {editing && <td><button className={`language-button${removedRow ? "" : " danger-button"}`} disabled={busy} onClick={() => {
                if (removedRow) setRemoved((items) => items.filter((item) => item !== rowIndex));
                else ask({
                  title: text("移除记录", "Remove row"), subject: text(`第 ${rowIndex + 1} 行`, `Row ${rowIndex + 1}`), danger: true,
                  description: text("可在确认数据前恢复此行。", "You can restore this row before confirming the dataset."),
                  button: text("确认移除", "Remove row"), run: () => setRemoved((items) => [...items, rowIndex]),
                });
              }}>{removedRow ? text("恢复行", "Restore row") : text("移除行", "Remove row")}</button></td>}
            </tr>;
          })}</tbody>
        </table></div>
        {editing && added.length > 0 && <details className="evidence-strip" open>
          <summary>{text("待补录记录", "Rows to append")} · {added.length}</summary>
          <div className="data-table-wrap"><table className="data-table"><thead><tr><th>{text("新行", "New row")}</th>{columns.map((column) => <th key={column}>{column}</th>)}<th>{text("操作", "Actions")}</th></tr></thead>
          <tbody>{added.map(({ key, values }, index) => <tr key={key}><th scope="row">{index + 1}</th>{columns.map((column) => <td key={column}><input className="auth-input review-cell-input" maxLength={500} disabled={busy} aria-label={text(`新增第 ${index + 1} 行 ${column}`, `New row ${index + 1} ${column}`)} value={Object.hasOwn(values, column) ? values[column] : ""} onChange={(event) => {
            const value = event.target.value;
            setAdded((items) => items.map((item) => item.key === key ? { ...item, values: { ...item.values, [column]: value } } : item));
          }}/></td>)}<td><button className="language-button danger-button" disabled={busy} onClick={() => {
            const discard = () => setAdded((items) => items.filter((item) => item.key !== key));
            if (Object.values(values).some((value) => value.trim())) ask({
              title: text("放弃补录", "Discard new row"), subject: text(`新增第 ${index + 1} 行`, `New row ${index + 1}`), danger: true,
              description: text("已填写的内容将被清除。", "The values entered in this row will be cleared."),
              button: text("确认放弃", "Discard row"), run: discard,
            });
            else discard();
          }}>{text("取消补录", "Remove addition")}</button></td></tr>)}</tbody></table></div>
        </details>}
        {editing && (removed.length > 0 || added.length > 0) && <p className="page-muted" role="status">{text(`待移除 ${removed.length} 行 · 待补录 ${added.length} 行`, `${removed.length} to remove · ${added.length} to append`)}</p>}
        {(pages > 1 || editing) && <div className="report-downloads">
          {pages > 1 && <><button className="language-button" disabled={busy || loading || currentPage === 0} onClick={() => setPage(currentPage - 1)}>{text("上一页", "Previous")}</button><span className="page-muted" role="status">{currentPage + 1} / {pages}</span><button className="language-button" disabled={busy || loading || currentPage + 1 === pages} onClick={() => setPage(currentPage + 1)}>{text("下一页", "Next")}</button></>}
          {editing && <><button className="language-button" disabled={busy || added.length >= 200} onClick={() => setAdded((items) => [...items, { key: crypto.randomUUID(), values: {} }])}>{text("补录一行", "Append row")}</button>
          <button className="send-button" disabled={busy || loading || (!awaitingReview && !dirty) || rowCount - removed.length + added.length < 1 || added.some(({ values }) => !Object.values(values).some((value) => value.trim()))} onClick={() => void saveRows()}>{busy ? text("正在保存…", "Saving…") : awaitingReview ? text("确认数据", "Confirm data") : text("保存新版本", "Save revision")}</button></>}
        </div>}
      </section>
    </>}
    {confirmation}
  </WorkspaceShell>;
}

function documentScroll(row: number) {
  window.requestAnimationFrame(() => {
    const target = window.document.getElementById(`source-row-${row}`);
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    target?.focus({ preventScroll: true });
  });
}
