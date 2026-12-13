import { datasetLink, dataRowLink } from "@/lib/evidence-link";
import { useState } from "react";
import Link from "next/link";
import type { Comparison } from "@/lib/ai/comparison-types";
import { useText } from "./shared";
import styles from "./analysis.module.css";

export function EvidenceRows({ rows, path, expected }: { rows: number[]; path: string; expected: number }) {
  const { text } = useText();
  const [page, setPage] = useState(0);
  const pages = Math.ceil(rows.length / 10);
  const current = Math.max(0, Math.min(page, pages - 1));
  if (!rows.length && !expected) return null;
  return <div className={styles.rows}>
    {expected > rows.length && <small>{text(`历史记录仅保存 ${rows.length}/${expected} 个行号，请重新分析。`, `Only ${rows.length}/${expected} row numbers saved. Rerun the analysis.`)}</small>}
    <div className={styles.controls}>
      {rows.slice(current * 10, current * 10 + 10).map(row => <Link prefetch={false} key={row} className="language-button" href={dataRowLink(path,row)}>{text(`第 ${row} 行`, `Row ${row}`)}</Link>)}
    </div>
    {pages > 1 && <div className={styles.controls}>
      <button className="language-button" type="button" disabled={!current} onClick={() => setPage(current - 1)}>{text("上一页", "Previous")}</button>
      <span aria-live="polite">{current + 1} / {pages} · {text(`共 ${rows.length} 行`, `${rows.length} rows`)}</span>
      <button className="language-button" type="button" disabled={current + 1 === pages} onClick={() => setPage(current + 1)}>{text("下一页", "Next")}</button>
      {pages > 2 && <button className="language-button" type="button" onClick={() => setPage(current === pages - 1 ? 0 : pages - 1)}>{current === pages - 1 ? text("首页", "First") : text("末页", "Last")}</button>}
    </div>}
  </div>;
}

function Timeline({ timeline: t, path }: { timeline: NonNullable<Comparison["sources"][number]["timeline"]>; path: string }) {
  const { text } = useText();
  const max = Math.max(...t.months.map(m => Math.abs(m.total ?? 0)), 1);
  return <>
    <p>{t.column} · {t.focus} · {text("月合计", "Monthly total")} <strong>{t.current ?? "—"}</strong>
      {t.excludedRows > 0 && text(` · 排除 ${t.excludedRows} 行无效日期`, ` · ${t.excludedRows} invalid dates excluded`)}</p>
    {[t.mom, t.yoy].map((base, i) => <p key={base.month}>
      {i ? text("同比", "YoY") : text("环比", "MoM")} · {base.month} · {base.percent === null
        ? base.value === 0 ? text("基数为零", "Zero baseline") : text("当月或基期无有效合计", "Current or baseline total unavailable")
        : `(${t.current} − ${base.value}) / |${base.value}| × 100% = ${base.percent}%`}
    </p>)}
    <p>{text("预测", "Forecast")} · {t.forecast.month} · <strong>{t.forecast.value ?? text("需要连续三个月的有效合计", "Three consecutive monthly totals required")}</strong></p>
    <small>{text("按最近三个月合计 A、B、C 做线性外推，预测值 = (A+B+C)/3 + C−A。未校正季节性和未结束月份。", "Linear estimate from the last three monthly totals A, B, C = (A+B+C)/3 + C−A. No adjustment for seasonality or partial months.")}</small>
    <p>{text("异常线索（环比绝对值 ≥ 30%）", "Signals (absolute MoM ≥ 30%)")} · {t.swings.map(s => `${s.month} (${s.percent}%)`).join(", ") || text("暂无可识别线索", "None identified")}</p>
    <details>
      <summary>{text("逐月走势与来源行", "Monthly trend and source rows")}</summary>
      {t.months.map(m => <details key={m.month}>
        <summary>
          <span className={styles.month}>{m.month}
            <span className={styles.track}><span style={{ width: Math.abs(m.total ?? 0) / max * 100 + "%" }} /></span>
            {m.rowCount ? m.total ?? text("无有效值", "No valid values") : text("缺月", "Missing")}
          </span>
        </summary>
        <small>{text("月合计 = 月内有效值之和", "Monthly total = sum of valid values")} · {m.rowNumbers.length}/{m.rowCount}</small>
        <EvidenceRows path={path} rows={m.rowNumbers} expected={m.rowNumbers.length}/>
      </details>)}
    </details>
  </>;
}

export function ComparisonEvidence({ comparison, versions }: { comparison: Comparison; versions?: Record<string, number> }) {
  const { text } = useText();
  return <section className={styles.comparison}>
    <h4>{comparison.metric} · {text("已逐行复核合计", "Totals checked against source rows")}</h4>
    <p>{text("各表独立求和，差值 = 本表合计 − 首表合计。请确认字段单位、时间跨度和重复记录。", "Summed separately. Difference = source total − first source total. Check units, date coverage and duplicates.")}</p>
    <div className={styles.sources}>{comparison.sources.map((source, i) => {
      const path = datasetLink(source.id, versions?.[source.id]);
      return <section className={styles.source} key={source.id}>
        <Link href={path}>{i + 1} · {source.name}</Link>
        <p>{text("全表合计", "Overall total")} <strong>{source.total ?? "—"}</strong> · {text("有效", "Valid")} {source.count}/{source.rowCount}
          {source.difference !== null && text(` · 差值 ${source.difference}`, ` · Difference ${source.difference}`)}</p>
        <details><summary>{text("求和公式与全部行号", "Sum and all contributing rows")}</summary>
          <p>Σ {comparison.metric} = {source.total ?? "—"}</p>
          <EvidenceRows path={path} expected={source.count} rows={source.rowNumbers}/>
        </details>
        {source.timeline ? <Timeline timeline={source.timeline} path={path}/> : <p>{text("无法确定日期列或月份，暂不计算月度趋势。", "No unambiguous date field or month. Monthly trend unavailable.")}</p>}
        <details><summary>{text("离群候选（最多五条）", "Outlier candidates (up to five)")}</summary>
          <p>{text("至少需要五个有效值。候选需复查原始记录。", "Requires five valid values. Check candidates against the source.")}</p>
          <small>{text("中位数", "Median")} M · z = 0.6745 × (x−M) / (MAD || max(|M| × 0.01, 1)) · |z| ≥ 3.5</small>
          {!source.outliers.length && <p>{text("暂无可识别候选", "None identified")}</p>}
          {source.outliers.map(o => <p key={o.row}><Link href={dataRowLink(path,o.row)}>{text(`第 ${o.row} 行`, `Row ${o.row}`)}</Link> · {o.value} · z = {o.score}</p>)}
        </details>
      </section>;
    })}</div>
  </section>;
}
