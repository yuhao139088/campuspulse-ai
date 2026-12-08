export type AnalysisStage = "reviewing_input" | "loading" | "statistics" | "retrieval" | "model" | "tools" | "reviewing_output" | "saving";

export type AnalysisUpdate<T> = { stage: AnalysisStage } | { result: T } | { error: string };

export async function streamAnalysis<T>(data: unknown, onStage: (stage: AnalysisStage) => void, signal?: AbortSignal) {
  const response = await fetch("/api/ai/analyze", { method: "POST", headers: { Accept: "application/x-ndjson", "Content-Type": "application/json" }, body: JSON.stringify(data), cache: "no-store", signal });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error ?? "Analysis request failed");
  }
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) return await response.json() as T;
  if (!response.body) throw new Error("Analysis stream is unavailable");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      pending += chunk.value;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line) continue;
        const update = JSON.parse(line) as AnalysisUpdate<T>;
        if ("error" in update) throw new Error(update.error);
        if ("result" in update) return update.result;
        if ("stage" in update) onStage(update.stage);
      }
    }
    throw new Error("The analysis connection closed before a result arrived / 分析连接已断开，请重试");
  } finally { await reader.cancel().catch(() => undefined); }
}
