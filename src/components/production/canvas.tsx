"use client";
import { datasetLink, dataRowLink } from "@/lib/evidence-link";
import dynamic from "next/dynamic";
import { RoundedSelect } from "@/components/rounded-select";
import { useActionDialog } from "@/components/action-dialog";
import { useEffect, useState, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { GripVertical, BarChart3, ChartLine, ChartPie, Check, Plus, Sparkles } from "lucide-react";
import { WorkspaceShell } from "@/components/workspace-shell";
import styles from "./canvas.module.css";
import { pointFilters, reorderCharts, palettes, type ChartFilter, type ChartSeries, chartMatchesColumns, chartSignature, chartsForDataset, importChartRecommendations, normalizeCanvasCharts, normalizeChartRecommendations, type CanvasChart, type ChartRecommendation } from "@/lib/charts";
import { Dataset, DatasetSelect, useResource, request, useText, Notice } from "./shared";

const Chart = dynamic(() => import("echarts-for-react"), { ssr: false });
type Config = { components: string[]; chartType: string; datasetId: string; dashboard?: boolean; charts?: unknown };
type Advice = { datasetId: string; answer: string; chartRecommendations: ChartRecommendation[] };
const chartIcons: Partial<Record<CanvasChart['type'], typeof BarChart3>> = { bar: BarChart3, line: ChartLine, pie: ChartPie };

export default function ProductionCanvas() {
  const { text, locale } = useText();
  const { ask, confirmation } = useActionDialog();
  const datasets = useResource<{ datasets: Dataset[] }>("/api/datasets");
  const [datasetId, setDatasetId] = useState("");
  const detail = useResource<{ dataset: Pick<Dataset, "id" | "status" | "rowCount">; columns: string[]; numericColumns: string[] }>(datasetId ? `/api/datasets/${encodeURIComponent(datasetId)}?view=chart-fields` : "");
  const [charts, setCharts] = useState<CanvasChart[]>([]);
  const [active, setActive] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("");
  const [metric, setMetric] = useState("");
  const [type, setType] = useState<CanvasChart["type"]>("bar");
  const [aggregation, setAggregation] = useState<CanvasChart["aggregation"]>("sum");
  const [groupByMonth, setGroupByMonth] = useState(false);
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  const [recommending, setRecommending] = useState(false);
  const [notice, setNotice] = useState("");
  const [advice, setAdvice] = useState<Advice | null>(null);
  const currentDataset = useRef("");
  const saveVersion = useRef(0);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [secondary, setSecondary] = useState("");
  const [dashboard, setDashboard] = useState(false);
  const [filters, setFilters] = useState<ChartFilter[]>([]);
  const [breakdown, setBreakdown] = useState("");
  const [dragged, setDragged] = useState("");

  useEffect(() => {
    request<{ config: Config | null }>("/api/canvas").then(({ config }) => {
      const query = new URLSearchParams(window.location.search);
      const fromUrl = query.get("dataset");
      const initialDataset = fromUrl || config?.datasetId || "";
      const stored = normalizeCanvasCharts(config?.charts, config?.datasetId ?? "");
      const scoped = chartsForDataset(stored, initialDataset);
      currentDataset.current = initialDataset;
      setDatasetId(initialDataset);
      setCharts(stored);
      setDashboard(config?.dashboard === true);
      setActive((scoped.find((chart) => chart.id === config?.chartType) ?? scoped[0])?.id ?? "");
      const requestedCategory = query.get("category");
      const requestedMetric = query.get("metric");
      if (fromUrl && requestedCategory && requestedMetric) {
        setCategory(requestedCategory);
        setMetric(requestedMetric);
        setType("line");
        setGroupByMonth(true);
        setShowAdd(true);
      }
      setLoaded(true);
    }).catch((problem) => setFailure(String(problem)));
  }, []);

  const datasetList = datasets.data?.datasets;
  const detailData = detail.data;
  const datasetDocument = detailData?.dataset.id === datasetId && detailData.dataset.status === "READY" ? detailData : undefined;
  const columns = datasetDocument?.columns ?? [];
  const numericColumns = datasetDocument?.numericColumns ?? [];
  const scopedCharts = charts.filter((chart) => chart.datasetId === datasetId && (!datasetList?.length || datasetList.some((item) => item.id === chart.datasetId)));
  const visibleCharts = datasetDocument ? scopedCharts.filter((chart) => chartMatchesColumns(chart, columns, numericColumns)) : [];
  const selected = visibleCharts.find((item) => item.id === active) ?? visibleCharts[0];
  const activeId = selected?.id ?? "";
  const savedActiveId = activeId || active;

  useEffect(() => {
    if (!loaded) return;
    const version = ++saveVersion.current;
    const timer = window.setTimeout(() => {
      setSaving(true);
      saveQueue.current = saveQueue.current.catch(() => undefined).then(() =>
        request("/api/canvas", "PUT", { components: charts.map((item) => item.id), chartType: savedActiveId, datasetId, charts, dashboard })
      ).then(() => {
        if (version === saveVersion.current) setNotice(locale === "zh" ? "已保存到云端" : "Saved to database");
      }).catch((problem) => {
        if (version === saveVersion.current) setFailure(String(problem));
      }).finally(() => {
        if (version === saveVersion.current) setSaving(false);
      });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [charts, savedActiveId, datasetId, loaded, locale, dashboard]);
  const chartLabels = {
    bar: text("柱状图", "Bar chart"), line: text("折线图", "Line chart"), pie: text("饼图", "Pie chart"),
    radar: text("雷达图", "Radar"), scatter: text("散点图", "Scatter"), heatmap: text("热力图", "Heatmap"),
    funnel: text("漏斗图", "Funnel"), combo: text("柱线组合图", "Bar and line"),
  };
  const aggregationLabels = { sum: text("求和", "Sum"), average: text("平均值", "Average"), count: text("记录计数", "Row count"), raw: text("原始数对", "Raw pairs") };
  const paletteNames = { lagoon: text("海湾", "Lagoon"), sunset: text("落日", "Sunset"), iris: text("鸢尾", "Iris") };
  const currentCharts = dashboard ? visibleCharts : selected ? [selected] : [];
  const plots = currentCharts.map((chart): CanvasChart => breakdown && !dashboard ? {
    ...chart, category: breakdown, type: "bar", secondary: undefined, groupByMonth: false,
    aggregation: chart.aggregation === "raw" ? "average" : chart.aggregation,
  } : chart);
  const summary = useSeries(datasetId, plots, filters, locale);
  const scatter = type === "scatter";
  const draft: CanvasChart = {
    id: "", title: title.trim() || (groupByMonth ? text(`${metric || category}按月统计`, `Monthly ${metric || category}`) : category),
    datasetId, type, category, aggregation: scatter ? "raw" : aggregation,
    metric: !scatter && aggregation === "count" ? "" : metric,
    ...(type === "combo" || type === "heatmap" ? { secondary } : {}),
    ...(!scatter && groupByMonth ? { groupByMonth: true } : {}),
  };
  function applyFilters(id: string, incoming: ChartFilter[]) {
    const next = filters.filter((item) => !incoming.some((filter) => filter.column === item.column && filter.kind === item.kind));
    if (next.length + incoming.length > 30) {
      setFailure(text("请先移除部分筛选条件，最多保留 30 项。", "Remove a filter first. Up to 30 filters are supported."));
      return;
    }
    setActive(id);
    setFilters([...next, ...incoming]);
  }

  function move(source: string, target: string) {
    setCharts((previous) => reorderCharts(previous, source, target));
    setDragged("");
  }

  const signatures = new Set(visibleCharts.map(chartSignature));
  const suggestions = advice?.datasetId === datasetId ? advice.chartRecommendations : [];
  const remainingSuggestions = suggestions.filter((chart) => !signatures.has(chartSignature(chart)));

  function chooseDataset(value: string) {
    currentDataset.current = value;
    setDatasetId(value);
    setFilters([]);
    setSecondary("");
    setBreakdown("");
    setDragged("");
    setActive("");
    setAdvice(null);
    setCategory("");
    setMetric("");
    setGroupByMonth(false);
    setNotice("");
    setFailure("");
  }

  async function recommend() {
    if (recommending || !loaded || !datasetId || !columns.length) return;
    const requestedDataset = datasetId;
    setRecommending(true);
    setFailure("");
    try {
      const result = await request<Advice>("/api/ai/analyze", "POST", {
        datasetId, locale, purpose: "chart_recommendations",
        prompt: text("推荐2到4个适合当前数据集的图表，返回可以直接导入的配置，并以简洁Markdown说明用途与限制。", "Recommend 2 to 4 charts for this dataset with importable configurations and concise Markdown explaining their use and limitations."),
      });
      if (currentDataset.current !== requestedDataset) return;
      if (result.datasetId !== requestedDataset) throw new Error(text("推荐数据集不匹配，请重新生成", "Recommendation dataset does not match; please retry"));
      const valid = normalizeChartRecommendations(result.chartRecommendations, columns, numericColumns);
      if (!valid.length) throw new Error(text("AI未返回可导入的图表，请重试", "AI returned no importable charts; please retry"));
      setAdvice({ ...result, chartRecommendations: valid });
    } catch (problem) {
      if (currentDataset.current === requestedDataset) setFailure(String(problem));
    } finally {
      setRecommending(false);
    }
  }

  function importSuggestions(recommendations: ChartRecommendation[]) {
    if (advice?.datasetId !== currentDataset.current || !loaded) return;
    const valid = normalizeChartRecommendations(recommendations, columns, numericColumns);
    const result = importChartRecommendations(charts, valid, () => crypto.randomUUID(), currentDataset.current);
    if (!result.added.length) return;
    setFailure("");
    setNotice("");
    setSaving(true);
    setCharts(result.charts);
    setActive(result.added[0].id);
  }

  return <WorkspaceShell production active="/canvas" title="" subtitle="">
    <div className="canvas-toolbar">
      <div><h2 className="page-heading">{text("真实数据图表画布", "Your data chart canvas")}</h2><p className="page-muted" role="status">{saving ? text("正在保存…", "Saving…") : notice}</p></div>
      <button className="send-button" onClick={() => setShowAdd(!showAdd)} disabled={!loaded || !columns.length || charts.length >= 30}>{text("添加图表", "Add chart")}</button>
    </div>
    <div className="canvas-dataset-picker"><DatasetSelect datasets={datasets.data?.datasets ?? []} value={datasetId} onChange={chooseDataset} /></div>
    <Notice error={failure || detail.error || datasets.error || summary?.error} />
    {showAdd && <section className="panel panel-pad chart-form">
      <label>{text("标题", "Title")}<input className="auth-input" maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label>{text("图表类型", "Chart type")}<RoundedSelect className="auth-input" value={type} onChange={(event) => {
        const next = event.target.value as CanvasChart["type"];
        setType(next);
        if (next === "scatter") { setGroupByMonth(false); setCategory(""); }
        if (next === "combo" && aggregation === "count") setAggregation("sum");
        setSecondary("");
      }}>{Object.entries(chartLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</RoundedSelect></label>
      <label>{scatter ? text("X 轴数值", "X metric") : text("分类字段", "Category")}<RoundedSelect className="auth-input" value={category} onChange={(event) => { setCategory(event.target.value); setGroupByMonth(false); }}><option value="">{text("选择字段", "Select column")}</option>{(scatter ? numericColumns : columns).map((item) => <option key={item}>{item}</option>)}</RoundedSelect></label>
      <label>{scatter ? text("Y 轴数值", "Y metric") : text("数值字段", "Metric")}<RoundedSelect className="auth-input" disabled={!scatter && aggregation === "count"} value={metric} onChange={(event) => setMetric(event.target.value)}><option value="">{text("选择字段", "Select column")}</option>{numericColumns.map((item) => <option key={item}>{item}</option>)}</RoundedSelect></label>
      {(type === "combo" || type === "heatmap") && <label>
        {type === "combo" ? text("折线数值字段", "Line metric") : text("纵轴分类", "Y category")}
        <RoundedSelect className="auth-input" value={secondary} onChange={(event) => setSecondary(event.target.value)}>
          <option value="">{text("选择字段", "Select column")}</option>
          {(type === "combo" ? numericColumns : columns).map((item) => <option disabled={item === (type === "combo" ? metric : category)} key={item}>{item}</option>)}
        </RoundedSelect>
      </label>}
      {!scatter && <label>{text("汇总方式", "Aggregation")}
        <RoundedSelect className="auth-input" value={aggregation} onChange={(event) => setAggregation(event.target.value as CanvasChart["aggregation"])}>
          {Object.entries(aggregationLabels).filter(([key]) => key !== "raw" && !(key === "count" && type === "combo")).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </RoundedSelect>
      </label>}
      {!scatter && <label className="setting-row"><input type="checkbox" checked={groupByMonth} onChange={(event) => setGroupByMonth(event.target.checked)}/>{text("日期按月汇总", "Group dates by month")}</label>}
      <button className="send-button" disabled={!chartMatchesColumns(draft, columns, numericColumns) || charts.length >= 30} onClick={() => {
        const id = crypto.randomUUID();
        setCharts((current) => [...current, { ...draft, id }]);
        setActive(id); setBreakdown(""); setShowAdd(false); setNotice(""); setFailure(""); setSaving(true);
      }}>{text("创建图表", "Create chart")}</button>
    </section>}
    <div className="canvas-layout production-canvas">
      <aside className="panel panel-pad canvas-sidebar">
        <h3>{text("图表", "Charts")}</h3>
        {!visibleCharts.length && <p className="page-muted">{datasetId ? text("当前数据集还没有图表，可以手动添加或导入AI推荐。", "No charts for this dataset yet. Create one or import an AI recommendation.") : text("先选择数据集，图表按数据集分别保存。", "Select a dataset first; charts are stored per dataset.")}</p>}
        {visibleCharts.map((chart) => <div className="canvas-item-row" key={chart.id}>
          <button className={"canvas-item " + (activeId === chart.id ? "active" : "")} onClick={() => { setActive(chart.id); setDashboard(false); setBreakdown(""); }}>{chart.title}</button>
          <button className="canvas-delete" aria-label={text("删除图表 ", "Delete chart ") + chart.title} onClick={() => ask({
            title: text("删除图表", "Delete chart"), subject: chart.title, danger: true,
            description: text("将从当前画布移除此图表。数据集会保留。", "This chart will be removed from the canvas. The dataset is retained."),
            button: text("确认删除", "Delete chart"), run: () => {
              setCharts((current) => current.filter((item) => item.id !== chart.id));
              if (active === chart.id) setActive("");
              setNotice(""); setSaving(true);
            },
          })}>×</button>
        </div>)}
        <div className="chart-recommendations">
          <div className="chart-recommendations-heading"><Sparkles size={16} /><h4>{text("AI 图表推荐", "AI chart recommendations")}</h4></div>
          <p className="page-muted">{text("根据当前数据推荐，点击即可加入画布。", "Recommendations for your data, ready to add to the canvas.")}</p>
          <button className="language-button" disabled={!loaded || !columns.length || recommending} onClick={() => void recommend()}>{recommending ? text("正在推荐…", "Recommending…") : text("AI 图表建议", "AI chart advice")}</button>
          {recommending && <p className="page-muted" role="status">{text("正在检查字段并生成可导入的配置…", "Checking fields and preparing chart configurations…")}</p>}
          {suggestions.length > 0 && <>
            <button className="send-button chart-import-all" disabled={!remainingSuggestions.length || charts.length >= 30} onClick={() => importSuggestions(remainingSuggestions)}>{remainingSuggestions.length ? text("全部加入画布", "Add all to canvas") : text("已全部加入", "All added")}</button>
            <div className="chart-recommendation-list">{suggestions.map((suggestion) => {
              const imported = signatures.has(chartSignature(suggestion));
              const Icon = chartIcons[suggestion.type] ?? BarChart3;
              return <article className="chart-recommendation-card" key={chartSignature(suggestion)}>
                <span className="chart-type-label"><Icon size={15} />{chartLabels[suggestion.type]}</span>
                <h4>{suggestion.title}</h4>
                <p className="chart-recommendation-reason">{suggestion.reason}</p>
                <dl><dt>{text("分类", "Category")}</dt><dd>{suggestion.category}</dd><dt>{text("指标", "Metric")}</dt><dd>{suggestion.metric || text("记录数", "Records")}</dd><dt>{text("汇总", "Aggregate")}</dt><dd>{aggregationLabels[suggestion.aggregation]}</dd></dl>
                <button className="language-button" disabled={imported || charts.length >= 30} aria-label={(imported ? text("已加入：", "Added: ") : text("加入画布：", "Add to canvas: ")) + suggestion.title} onClick={() => importSuggestions([suggestion])}>{imported ? <Check size={14} /> : <Plus size={14} />}{imported ? text("已加入", "Added") : text("加入画布", "Add to canvas")}</button>
              </article>;
            })}</div>
            <a className="chart-advice-link" href="#chart-advice-details">{text("查看完整推荐说明", "Read recommendation details")} ↓</a>
          </>}
          {charts.length >= 30 && <p className="page-muted">{text("画布最多30个图表，请先删除一个。", "The canvas holds 30 charts. Remove one to add more.")}</p>}
        </div>
      </aside>
      <div className={styles.workspace}>
        {selected && <section className={styles.tools + " panel panel-pad"}>
          <div className={styles.controls}>
            <button className="language-button" aria-pressed={!dashboard} onClick={() => setDashboard(false)}>{text("单图", "Single chart")}</button>
            <button className="language-button" aria-pressed={dashboard} onClick={() => { setDashboard(true); setBreakdown(""); }}>{text("仪表盘", "Dashboard")}</button>
            {dashboard && <span className="page-muted">{text("拖动手柄或用箭头调整顺序", "Drag the handle or use arrows to reorder")}</span>}
          </div>
          <p className="page-muted">{text("点击数据点或数值表中的分类，联动筛选当前数据集。", "Select a point or a category in the table to filter this dataset.")}</p>
          {filters.length > 0 && <>
            <div className={styles.controls}>
              {filters.map((item, i) => <button key={i} className="language-button" onClick={() => {
                setFilters(filters.filter((_, index) => index !== i));
                if (filters.length === 1) setBreakdown("");
              }}>{item.column} · {item.value === null ? text("（缺失）", "(Missing)") : JSON.stringify(item.value)} ×</button>)}
              <button className="language-button" onClick={() => { setFilters([]); setBreakdown(""); }}>{text("清除筛选", "Clear filters")}</button>
            </div>
            <label>{text("按其他字段下钻", "Break down by")}
              <RoundedSelect className="auth-input" value={breakdown} onChange={(event) => { setBreakdown(event.target.value); setDashboard(false); }}>
                <option value="">{text("原图", "Original chart")}</option>
                {columns.map((column) => <option key={column}>{column}</option>)}
              </RoundedSelect>
            </label>
            {summary?.data && <details className={styles.values}>
              <summary>{text("匹配行", "Matching rows")} · {summary.data.rowCount} {summary.data.rowCount > 50 && text("（前 50 行）", "(first 50)")}</summary>
              <div className={styles.controls}>{summary.data.rowNumbers.map((n) =>
                <a key={n} className="language-button" href={dataRowLink(datasetLink(datasetId, summary.data?.version), n)}>#{n}</a>)}</div>
            </details>}
          </>}
        </section>}
        {!selected && <section className="panel panel-pad canvas-board">
          <h3>{text("添加图表开始可视化", "Add a chart to visualize data")}</h3>
          <div className="report-empty" role="status">{datasetId ? text("当前数据集还没有图表，手动添加图表或导入AI推荐。", "No charts for this dataset yet. Create a chart or import an AI recommendation.") : text("选择数据集，手动添加图表或导入AI推荐。", "Select a dataset, then create a chart or import an AI recommendation.")}</div>
        </section>}
        <div className={styles.grid}>
          {plots.map((chart, index) => {
            const data = summary?.data?.series[index];
            const dragLabel = text("拖动排序", "Drag to reorder");
            return <section className={styles.card + " panel panel-pad canvas-board"} key={chart.id}
              data-chart-id={chart.id} data-dragging={dragged === chart.id}>
              {dashboard && <div className={styles.controls}>
                <span className={styles.grip} title={dragLabel} aria-label={dragLabel}
                  onPointerDown={(event) => {
                    if (!event.isPrimary || event.button !== 0) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setDragged(chart.id);
                  }}
                  onPointerMove={(event) => {
                    if (dragged !== chart.id || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                    if (event.clientY < 48) window.scrollBy(0, -16);
                    if (event.clientY > window.innerHeight - 48) window.scrollBy(0, 16);
                  }}
                  onPointerUp={(event) => {
                    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-chart-id]");
                    if (target?.dataset.chartId) move(chart.id, target.dataset.chartId);
                    setDragged("");
                  }}
                  onLostPointerCapture={() => setDragged("")}><GripVertical size={20}/>{index + 1}</span>
                <button className="language-button" aria-label={text("前移 ", "Move earlier ") + chart.title} disabled={!index} onClick={() => move(chart.id, plots[index - 1].id)}>↑</button>
                <button className="language-button" aria-label={text("后移 ", "Move later ") + chart.title} disabled={index === plots.length - 1} onClick={() => move(chart.id, plots[index + 1].id)}>↓</button>
              </div>}
              <div className="board-header">
                <h3>{chart.title}{breakdown && " · " + breakdown}</h3>
                <div className={styles.controls}>
                  {palettes.map((name) => <button key={name} className={styles.swatch}
                    aria-label={paletteNames[name]} title={paletteNames[name]} aria-pressed={(chart.palette ?? "lagoon") === name}
                    onClick={() => setCharts((items) => items.map((item) => item.id === chart.id ? { ...item, palette: name } : item))}>
                    {colors[name].slice(0, 3).map((color) => <span key={color} style={{ backgroundColor: color }} />)}
                  </button>)}
                </div>
              </div>
              <div className="board-footer">
                <span>{datasetDocument?.dataset.rowCount ?? 0} {text("源数据行", "source rows")}</span>
                <span>{[chartLabels[chart.type], chart.category, chart.groupByMonth && text("按月", "Monthly"), chart.type === "heatmap" && chart.secondary, chart.metric, chart.type === "combo" && chart.secondary, aggregationLabels[chart.aggregation]].filter(Boolean).join(" · ")}</span>
              </div>
              {data ? <ChartPlot chart={chart} data={data} filter={(incoming) => applyFilters(chart.id, incoming)} text={text} />
                : <p className="page-muted" role="status">{summary?.error ? text("图表汇总未完成。", "Chart aggregation failed.") : text("正在汇总图表数据…", "Calculating chart values…")}</p>}
            </section>;
          })}
        </div>
      </div>
    </div>
    {advice?.datasetId === datasetId && <section className="panel panel-pad chart-advice-details" id="chart-advice-details">
      <div className="chart-recommendations-heading"><Sparkles size={18} /><h3>{text("AI 推荐说明", "AI recommendation details")}</h3></div>
      <div className="prose-report chart-advice-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]}>{advice.answer}</ReactMarkdown></div>
    </section>}
    {confirmation}
  </WorkspaceShell>;
}
const colors = {
  lagoon: ["#4de1d4", "#a995ff", "#6aa3ff", "#f5bd74", "#f483a2"],
  sunset: ["#ffb566", "#ff7998", "#e3cd7a", "#a6baff", "#65d3c2"],
  iris: ["#bdacff", "#70c7ff", "#f891c5", "#79e4c9", "#ffe394"],
};

type Translate = (zh: string, en: string) => string;
type Summary = { datasetId: string; version: number; series: ChartSeries[]; rowCount: number; rowNumbers: number[] };

function useSeries(dataset: string, charts: CanvasChart[], filters: ChartFilter[], locale: string) {
  const [response, setResponse] = useState<{ key: string; data?: Summary; error?: string }>();
  const key = charts.length ? JSON.stringify({
    dataset, filters, locale,
    charts: charts.map(({ type, metric, category, secondary, groupByMonth, aggregation }) =>
      ({ type, metric, category, secondary, groupByMonth, aggregation })),
  }) : "";
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    async function load() {
      try {
        const result = await fetch("/api/canvas/series", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: key,
          cache: "no-store", signal: controller.signal,
        });
        const data = await result.json();
        if (!result.ok) throw new Error(data.error);
        if (!controller.signal.aborted) setResponse({ key, data });
      } catch (error) {
        if (!controller.signal.aborted) setResponse({ key, error: String(error) });
      }
    }
    void load();
    return () => controller.abort();
  }, [key]);
  return response?.key === key ? response : undefined;
}

function plotWarning(chart: CanvasChart, data: ChartSeries, text: Translate) {
  const { values, groups, secondValues } = data;
  if (![...values, ...secondValues].some((value) => value !== null)) {
    return text("没有可汇总的有效值。", "No valid values to plot.");
  }
  if (chart.type === "radar" && (groups < 3 || groups > 16 || values.includes(null))) {
    return text("雷达图需要 3 至 16 个有数值的分类，请查看下方数值。", "Radar needs 3–16 categories with values. See the table below.");
  }
  if (chart.type === "pie" || chart.type === "funnel") {
    if (groups > values.length || values.some((v) => v === null || v < 0) || !values.some((v) => v! > 0)) {
      return text("此图需要完整的非负数据且总和大于零。请缩小范围或查看数值。", "This chart needs complete non-negative data with a positive total. Narrow the selection or view values.");
    }
  }
  return "";
}

function plotOption(chart: CanvasChart, data: ChartSeries, text: Translate) {
  const { labels, values, otherLabels, secondValues } = data;
  const color = colors[chart.palette ?? "lagoon"];
  const ink = "#bed1e0";
  const axisLabel = { color: ink, hideOverlap: true, width: 68, overflow: "truncate" };
  const base = {
    color, textStyle: { color: ink }, animationDuration: 250,
    tooltip: { trigger: "item", confine: true, renderMode: "richText" },
  };
  const grid = { left: 10, right: 14, bottom: 16, top: 32, containLabel: true };
  const measure = chart.metric || text("记录数", "Row count");
  const numberAxis = { type: "value", axisLabel, splitLine: { lineStyle: { color: "#304359" } } };
  const numeric = values.filter((v): v is number => v !== null);
  const min = Math.min(...numeric);
  const max = Math.max(...numeric);
  if (chart.type === "radar") {
    return {
      ...base,
      radar: {
        radius: "59%", axisName: { color: ink, width: 48, overflow: "truncate" },
        indicator: labels.map((name) => ({ name, min: Math.min(0, min), max: Math.max(0, max) || (min < 0 ? 0 : 1) })),
        splitArea: { show: false }, splitLine: { lineStyle: { color: "#425571" } },
      },
      series: [{ type: "radar", areaStyle: { opacity: 0.2 }, data: [{ name: measure, value: values }] }],
    };
  }
  if (chart.type === "pie" || chart.type === "funnel") {
    const series = chart.type === "pie" ? { type: "pie", radius: ["32%", "64%"], avoidLabelOverlap: true }
      : { type: "funnel", sort: "none", top: 10, bottom: 10, gap: 3, label: { position: "inside", color: "#091724" } };
    return { ...base, series: [{ ...series, name: measure, labelLayout: { hideOverlap: true }, data: labels.map((name, i) => ({ name, value: values[i] })) }] };
  }
  if (chart.type === "scatter") {
    return {
      ...base, grid: { ...grid, bottom: 35 },
      xAxis: { ...numberAxis, scale: true, name: chart.category, nameLocation: "middle", nameGap: 24 },
      yAxis: { ...numberAxis, scale: true, name: measure },
      series: [{ type: "scatter", symbolSize: 12, data: labels.map((x, i) => [Number(x), values[i]]) }],
    };
  }
  if (chart.type === "heatmap") {
    const x = [...new Set(labels)], y = [...new Set(otherLabels)];
    const axis = { type: "category", axisLabel, splitArea: { show: true } };
    return {
      ...base, grid: { ...grid, bottom: 65 }, xAxis: { ...axis, data: x }, yAxis: { ...axis, data: y },
      visualMap: { min, max: max === min ? min + 1 : max, dimension: 2, orient: "horizontal", left: "center", bottom: 4,
        itemWidth: 12, itemHeight: 94, textStyle: { color: ink }, inRange: { color: ["#344768", color[0]] } },
      series: [{ type: "heatmap", name: measure, data: labels.map((label, i) => [x.indexOf(label), y.indexOf(otherLabels[i]), values[i]]) }],
    };
  }
  const combo = chart.type === "combo";
  return {
    ...base, grid: { ...grid, top: combo ? 52 : 22 },
    legend: combo ? { type: "scroll", textStyle: { color: ink }, pageTextStyle: { color: ink } } : undefined,
    tooltip: { ...base.tooltip, trigger: "axis" },
    xAxis: { type: "category", data: labels, axisLabel: { ...axisLabel, rotate: 25 } },
    yAxis: combo ? [numberAxis, { ...numberAxis, splitLine: { show: false } }] : numberAxis,
    series: [
      { type: combo ? "bar" : chart.type, name: measure, data: values, connectNulls: false, barMaxWidth: 46, symbolSize: 9 },
      ...(combo ? [{ type: "line", name: chart.secondary, data: secondValues, yAxisIndex: 1, connectNulls: false, symbolSize: 9 }] : []),
    ],
  };
}

function ChartPlot({ chart, data, filter, text }: {
  chart: CanvasChart; data: ChartSeries; filter: (filters: ChartFilter[]) => void; text: Translate;
}) {
  const chartRef = useRef<{ getDataURL: (options: Record<string, unknown>) => string } | null>(null);
  const warning = plotWarning(chart, data, text);
  const combo = chart.type === "combo";
  const heat = chart.type === "heatmap";
  const missing = text("无有效值", "No valid value");
  const gaps = data.labels.filter((_, i) => !data.sizes[i]);
  const choose = (i: number) => filter(pointFilters(chart, data, i));
  function download() {
    const url = chartRef.current?.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: "#07111e" });
    if (url) {
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = chart.title + ".png";
      anchor.click();
    }
  }
  return <>
    {combo && <p className="page-muted">{text("柱 · 左轴", "Bars · left axis")} {chart.metric} / {text("线 · 右轴", "Line · right axis")} {chart.secondary}</p>}
    {chart.type === "funnel" && <p className="page-muted">{text("按分类出现顺序展示，不推断转化率。", "In source category order. No conversion rate inferred.")}</p>}
    {chart.type === "radar" && <p className="page-muted">{text("在数值表中选择分类以联动筛选。", "Select a category in the values table to filter.")}</p>}
    {!warning ? <div className={styles.plot + " board-chart"}>
      <Chart option={plotOption(chart, data, text)} notMerge style={{ width: "100%", height: "100%" }}
        onChartReady={(instance) => { chartRef.current = instance; }}
        onEvents={{ click: ({ dataIndex }: { dataIndex: number }) => {
          if (chart.type !== "radar" && data.sizes[dataIndex]) choose(dataIndex);
        } }} />
    </div> : <p role="status" className="page-muted">{warning}</p>}
    {gaps.length > 0 && <p className="page-muted">{text("缺月", "Missing months")} · {gaps.join(", ")}</p>}
    {data.excludedDates > 0 && <p className="page-muted">{text("已排除无效日期行", "Rows with invalid dates excluded")} · {data.excludedDates}</p>}
    {chart.type === "scatter" && <p className="page-muted">{text("有效数对", "Valid pairs")} · {data.groups} / {data.rowCount}</p>}
    {data.groups > data.labels.length && <p className="page-muted">{text(`共 ${data.groups} 项，显示前 ${data.labels.length} 项。`, `Showing the first ${data.labels.length} of ${data.groups} items.`)}</p>}
    <div className={styles.controls}>
      {!warning && <button className="language-button" onClick={download}>{text("导出 PNG", "Export PNG")}</button>}
    </div>
    {!!data.labels.length && <details className={styles.values}>
      <summary>{text("查看图表数值与下钻", "View chart values and drill down")}</summary>
      <div className={styles.scroll}><table className="data-table">
        <thead><tr><th scope="col">{chart.category}</th>
          {heat && <th scope="col">{chart.secondary}</th>}
          <th scope="col">{chart.metric || text("记录数", "Row count")}</th>
          {combo && <th scope="col">{chart.secondary}</th>}
          <th scope="col">{text("有效 / 总行数", "Valid / rows")}</th>
        </tr></thead>
        <tbody>{data.labels.map((label, i) => <tr key={i}>
          <th scope="row"><button className="language-button" disabled={!data.sizes[i]} onClick={() => choose(i)}>{label}</button></th>
          {heat && <td>{data.otherLabels[i]}</td>}
          <td>{data.sizes[i] ? data.values[i] ?? missing : text("缺月", "Missing month")}</td>
          {combo && <td>{data.sizes[i] ? data.secondValues[i] ?? missing : "—"}</td>}
          <td>{data.counts[i]}{combo && " · " + data.secondCounts[i]} / {data.sizes[i]}</td>
        </tr>)}</tbody>
      </table></div>
    </details>}
  </>;
}
