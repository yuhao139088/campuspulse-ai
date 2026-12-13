import { aiConfig } from "../system-config";
import { reserveAttempt } from "./meter";
import { ApiError } from "../errors";

type Message = { role: string; content?: unknown; tool_calls?: unknown; tool_call_id?: string };

async function requester() {
  const { getServerSession } = await import("next-auth");
  const { authOptions } = await import("../auth");
  return (await getServerSession(authOptions))?.user?.id || "@service";
}

export async function callAI(messages: Message[], options: { json?: boolean; tools?: unknown[]; timeout?: number; signal?: AbortSignal; service?: boolean } = {}) {
  options.signal?.throwIfAborted();
  const config = await aiConfig();
  if (!config.enabled) throw new Error("AI is disabled by the system administrator");
  const key = config.apiKey;
  if (!key || !config.baseUrl) throw new Error("AI service is not configured");
  const vision = messages.some(m => Array.isArray(m.content));
  const main = vision ? config.visionModel : config.model;
  const spare = vision ? config.fallbackVision : config.fallbackModel;
  const models = spare && spare !== main ? [main, spare] : [main];
  const actor = options.service ? "@service" : await requester();
  const max = options.timeout ?? config.timeout * 1000;
  const deadline = AbortSignal.timeout(max);
  for (const model of models) {
    options.signal?.throwIfAborted();
    deadline.throwIfAborted();
    const record = await reserveAttempt(actor, model, config.dailyCalls);
    const signals = [deadline];
    if (options.signal) signals.push(options.signal);
    if (model === main && models.length > 1) signals.push(AbortSignal.timeout(Math.ceil(max * 0.65)));
    try {
      const response = await fetch(config.baseUrl.replace(/\/$/, "") + "/chat/completions", {
        method: "POST", redirect: "error",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify({ model, temperature: 0.15, messages,
          ...(options.json ? { response_format: { type: "json_object" } } : {}),
          ...(options.tools ? { tools: options.tools, tool_choice: "auto" } : {}) }),
        signal: AbortSignal.any(signals),
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (![404,408,429].includes(response.status) && response.status < 500)
          throw new ApiError(502, "AI request refused / 模型服务拒绝请求，请检查配置");
        throw new Error("AI upstream HTTP " + response.status);
      }
      const payload = await response.json();
      const message = payload.choices?.[0]?.message;
      if (!message || (!message.tool_calls?.length && !message.content?.trim?.())) throw new Error("Empty AI response");
      await record(payload.usage, config).catch(() => console.warn("AI usage update incomplete"));
      return { model, content: typeof message.content === "string" ? message.content.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim() : "", tool_calls: message.tool_calls as Array<{ id: string; function: { name: string; arguments: string } }> | undefined };
    } catch (error) {
      if (options.signal?.aborted || deadline.aborted || error instanceof ApiError || model === models.at(-1)) throw error;
    }
  }
  throw new Error("Model unavailable");
}
