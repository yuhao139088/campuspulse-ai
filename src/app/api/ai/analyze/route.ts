import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { workspaceAccess, apiFailure, audit, ApiError } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { runAgent } from "@/lib/ai/agent";
import { runDemoAgent } from "@/lib/ai/demo-agent";
import { workspaceAnalysis, followUpContext, readySources, sourceIds } from "@/lib/ai/saved-analysis";
import type { AnalysisStage, AnalysisUpdate } from "@/lib/ai/analysis-progress";
import { approvedModerationReplay, reviewContent } from "@/lib/security/moderation";

export async function POST(request: Request) {
  try {
    const identifier = z.string().trim().min(1).max(100);
    const data = z.object({ prompt: z.string().trim().min(1).max(2000), locale: z.enum(["zh", "en"]).default("zh"), datasetId: identifier.optional(), datasetIds: z.array(identifier).min(1).max(4).optional(), parentAnalysisId: identifier.optional(), purpose: z.literal("chart_recommendations").optional() }).parse(await request.json());
    const selected = data.datasetIds ?? (data.datasetId ? [data.datasetId] : []);
    if (new Set(selected).size !== selected.length || (data.datasetId && selected[0] !== data.datasetId) ||
      (data.purpose && (selected.length > 1 || data.parentAnalysisId))) {
      throw new ApiError(400, "Invalid dataset selection / 数据集选择无效");
    }
    const { user, space } = await workspaceAccess(true);
    if (user.demo && (selected.length > 1 || data.parentAnalysisId)) throw new ApiError(400, "Real datasets required / 请使用真实数据集");
    if (user.demo) return NextResponse.json({ mode: "demo", ...runDemoAgent(data.prompt, data.locale) });
    const actor = { userId: user.id, spaceId: space.id };
    async function save(signal: AbortSignal, onStage?: (stage: AnalysisStage) => void) {
      onStage?.("reviewing_input");
      await reviewContent(actor, "aiText", "analysis_input", data.prompt, signal);
      const parent = data.parentAnalysisId ? await workspaceAnalysis(space.id, data.parentAnalysisId, selected[0]) : null;
      const ids = parent ? sourceIds(parent.dataset.id, parent.result) : selected;
      if (selected.length && JSON.stringify(selected) !== JSON.stringify(ids)) {
        throw new ApiError(409, "Follow-up sources changed / 追问的数据集与原分析不一致");
      }
      const previous = parent ? followUpContext(parent) : undefined;
      const revisions = ids.length ? await prisma.dataset.findMany({
        where: { spaceId: space.id, id: { in: ids } }, select: { id: true, updatedAt: true }, orderBy: { id: "asc" },
      }) : [];
      const key = JSON.stringify(["analysis-v3", ids, revisions, data.parentAnalysisId, data.prompt, data.locale, data.purpose]);
      const replay = ids.length ? await approvedModerationReplay<Awaited<ReturnType<typeof runAgent>>>(actor, "analysis_output", key) : null;
      const computed = replay ?? await runAgent(space.id, data.prompt, data.locale, ids[0], data.purpose, onStage, signal, { datasetIds: ids, previous });
      const actual = sourceIds(computed.datasetId, computed);
      if (ids.length && JSON.stringify(ids) !== JSON.stringify(actual)) throw new ApiError(409, "Analysis sources changed / 分析来源不一致");
      if (replay || ids.length > 1) await readySources(space.id, actual);
      const result = { ...computed, ...(parent ? { parentAnalysisId: parent.id } : {}) };
      onStage?.("reviewing_output");
      await reviewContent(actor, "aiText", "analysis_output",
        [result.answer, ...(result.actionPlan ?? []), ...(result.chartRecommendations ?? []).flatMap(({ title, reason }) => [title, reason])].join("\n"), signal,
        ids.length ? { key, data: result } : undefined);
      signal.throwIfAborted();
      onStage?.("saving");
      const analysis = await prisma.analysis.create({ data: { prompt: data.prompt, answer: result.answer, locale: data.locale, model: result.model, datasetId: result.datasetId, userId: user.id, tools: result.tools, evidence: result.evidence, result: result as unknown as Prisma.InputJsonValue } });
      await audit(user.id, space.id, "analysis.create", { analysisId: analysis.id, prompt: data.prompt, datasetId: result.datasetId, datasetIds: actual, parentAnalysisId: parent?.id ?? null, tools: result.tools.length });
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
    const { user, space, role } = await workspaceAccess();
    const id = new URL(request.url).searchParams.get("id");
    const where = { dataset: { spaceId: space.id } };
    const dataset = { select: { id: true, name: true } } as const;
    if (id) {
      if (user.demo) throw new ApiError(404, "Analysis not found / 未找到这条分析");
      const analysis = await workspaceAnalysis(space.id, id);
      return NextResponse.json({ analysis });
    }
    return NextResponse.json({
      analyses: user.demo ? [] : await prisma.analysis.findMany({ where, select: { id: true, prompt: true, datasetId: true, dataset, createdAt: true }, orderBy: { createdAt: "desc" }, take: 30 }),
      canEdit: !user.demo && ["OWNER", "ADMIN", "EDITOR"].includes(role),
    });
  }
  catch (error) { return apiFailure(error); }
}
export async function DELETE(request: Request) {
  try {
    const { user, space } = await workspaceAccess(true);
    if (user.demo) throw new ApiError(403, "Demo workspace is read-only / 演示工作区为只读");
    const id = z.string().trim().min(1).max(100).parse(new URL(request.url).searchParams.get("id") ?? "");
    const analysis = await prisma.analysis.findFirst({ where: { id, dataset: { spaceId: space.id } }, select: { id: true, prompt: true, datasetId: true } });
    if (!analysis) throw new ApiError(404, "Analysis not found / 未找到这条分析");
    await prisma.$transaction(async (tx) => {
      const followUps = await tx.analysis.findMany({ where: { dataset: { spaceId: space.id }, result: { path: ["parentAnalysisId"], equals: id } }, select: { id: true, result: true } });
      for (const followUp of followUps) {
        const result = { ...(followUp.result as Record<string, unknown>) };
        delete result.parentAnalysisId;
        await tx.analysis.update({ where: { id: followUp.id }, data: { result: result as Prisma.InputJsonValue } });
      }
      await tx.actionTask.updateMany({ where: { spaceId: space.id, analysisId: id }, data: { analysisId: null } });
      await tx.analysis.delete({ where: { id } });
    });
    await audit(user.id, space.id, "analysis.delete", { analysisId: id, prompt: analysis.prompt, datasetId: analysis.datasetId });
    return NextResponse.json({ ok: true });
  } catch (error) { return apiFailure(error); }
}
