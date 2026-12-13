import { Notice, useResource, useText } from "./shared";
type Row = { model:string; calls:number; responses:number; metered:number; priced:number; estimated:number; input:number; output:number };
export function MeterPanel() {
  const {text} = useText();
  const {data,error,refresh,loading} = useResource<{rows:Row[]}>("/api/platform/usage");
  return <section className="system-config-card" style={{marginTop:20}}>
    <div className="page-toolbar">
      <h3>{text("近 30 天模型用量","Model usage · last 30 days")}</h3>
      <button className="language-button" disabled={loading} onClick={() => void refresh()}>{text("刷新","Refresh")}</button>
    </div>
    <Notice error={error} loading={loading}/>
    {data && !data.rows.length && <p className="page-muted">{text("暂无请求记录","No requests recorded yet")}</p>}
    {data?.rows.map(item => <div className="setting-row" style={{flexWrap:"wrap", overflowWrap:"anywhere"}} key={item.model}>
      <strong>{item.model}</strong><span>{text("成功 / 请求","Responses / attempts")} {item.responses} / {item.calls}</span>
      <span>{text("输入 / 输出","Input / output")} {item.input.toLocaleString()} / {item.output.toLocaleString()} tokens</span>
      <span>{text("含用量","Metered")} {item.metered} · {text("已计价","Priced")} {item.priced} · {item.priced ? "≈ ¥" + item.estimated.toFixed(4) : text("暂无估价","Not priced")}</span>
    </div>)}
    <p className="system-hint">{text("按北京时间每日重置。多轮分析与备用模型逐次计数，系统审核不占个人额度。仅对返回用量且输入、输出单价均已设置的请求估算费用，所有模型使用统一参考单价。","Resets daily at UTC+8. Each turn and fallback counts separately. System moderation is exempt. Estimates use shared rates only for responses with usage and both prices configured.")}</p>
  </section>;
}
