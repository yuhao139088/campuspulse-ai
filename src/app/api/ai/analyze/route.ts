import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { workspaceAccess, apiFailure, audit, ApiError } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { runAgent } from "@/lib/ai/agent";
import { runDemoAgent } from "@/lib/ai/demo-agent";
import { workspaceAnalysis } from "@/lib/ai/saved-analysis";
import type { AnalysisStage, AnalysisUpdate } from "@/lib/ai/analysis-progress";
import { approvedModerationReplay, reviewContent } from "@/lib/security/moderation";

export async function POST(request: Request) {
  try {
    const data = z.object({ prompt: z.string().trim().min(1).max(2000), locale: z.enum(["zh", "en"]).default("zh"), datasetId: z.string().optional(), purpose: z.literal("chart_recommendations").optional() }).parse(await request.json());
    const { user, space } = await workspaceAccess(true);
    if (user.demo) return NextResponse.json({ mode: "demo", ...runDemoAgent(data.prompt, data.locale) });
    const actor = { userId: user.id, spaceId: space.id };
    async function save(signal: AbortSignal, onStage?: (stage: AnalysisStage) => void) {
      onStage?.("reviewing_input");
      await reviewContent(actor, "aiText", "analysis_input", data.prompt, signal);
      const key = JSON.stringify(["verified-figures", data.datasetId, data.prompt, data.locale, data.purpose]);
      const replay = data.datasetId ? await approvedModerationReplay<Awaited<ReturnType<typeof runAgent>>>(actor, "analysis_output", key) : null;
      if (replay) {
        const dataset = await prisma.dataset.findFirst({ where: { id: replay.datasetId, spaceId: space.id }, select: { id: true } });
        if (!dataset) throw new ApiError(404, "Dataset not found / 未找到数据集");
      }
      const result = replay ?? await runAgent(space.id, data.prompt, data.locale, data.datasetId, data.purpose, onStage, signal);
      onStage?.("reviewing_output");
      await reviewContent(actor, "aiText", "analysis_output",
        [result.answer, ...(result.actionPlan ?? []), ...(result.chartRecommendations ?? []).flatMap(({ title, reason }) => [title, reason])].join("\n"), signal,
        data.datasetId ? { key, data: result } : undefined);
      signal.throwIfAborted();
      onStage?.("saving");
      const analysis = await prisma.analysis.create({ data: { prompt: data.prompt, answer: result.answer, locale: data.locale, model: result.model, datasetId: result.datasetId, userId: user.id, tools: result.tools, evidence: result.evidence, result: result as unknown as Prisma.InputJsonValue } });
      await audit(user.id, space.id, "analysis.create", { analysisId: analysis.id, prompt: data.prompt, datasetId: result.datasetId, tools: result.tools.length });
      return { ...result, id: analysis.id };
    }
    if (!data.purpose && request.headers.get("accept")?.includes("application/x-ndjson")) {
      const encoder = new TextEncoder();
      const cancellation = new AbortController();
      const signal = AbortSignal.any([request.signal, cancellation.signal]);
      let closed = false;
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const emit = (update: AnalysisUpdate<Awaited<ReturnType<typeof save>>>) => {
            if (!closed) controller.enqueue(encoder.encode(JSON.stringify(update) + "\n"));
          };
          try { emit({ result: await save(signal, (stage) => emit({ stage })) }); }
          catch (problem) {
            if (!signal.aborted) {
              const failure = await apiFailure(problem).json();
              emit({ error: failure.error ?? "Analysis failed" });
            }
          } finally { if (!closed) controller.close(); }
        },
        cancel() { closed = true; cancellation.abort(); },
      });
      return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" } });
    }
    return NextResponse.json(await save(request.signal));
  } catch (error) { return apiFailure(error); }
}
export async function GET(request: Request) {
  try {
    const { user, space } = await workspaceAccess();
    const id = new URL(request.url).searchParams.get("id");
    const where = { dataset: { spaceId: space.id } };
    const dataset = { select: { id: true, name: true } } as const;
    if (id) {
      if (user.demo) throw new ApiError(404, "Analysis not found / 未找到这条分析");
      const analysis = await workspaceAnalysis(space.id, id);
      return NextResponse.json({ analysis });
    }
    return NextResponse.json({ analyses: user.demo ? [] : await prisma.analysis.findMany({ where, select: { id: true, prompt: true, datasetId: true, dataset, createdAt: true }, orderBy: { createdAt: "desc" }, take: 30 }) });
  }
  catch (error) { return apiFailure(error); }
}
