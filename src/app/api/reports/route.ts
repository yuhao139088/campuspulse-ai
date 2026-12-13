import { reportView } from "@/lib/reports/view";
import { reportTemplate, plain } from "@/lib/reports/template";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { workspaceAccess, apiFailure, audit, ApiError } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { runAgent } from "@/lib/ai/agent";
import { runDemoAgent } from "@/lib/ai/demo-agent";
import { workspaceAnalysis } from "@/lib/ai/saved-analysis";
import { evidenceReport } from "@/lib/ai/evidence-report";
import { approvedModerationReplay, reviewContent } from "@/lib/security/moderation";

export async function GET() {
  try {
    const { user, space, role } = await workspaceAccess();
    if (user.demo) return NextResponse.json({ reports: [] });
    const reports = await prisma.report.findMany({ where: { spaceId: space.id }, select: { id: true, title: true, datasetId: true, updatedAt: true }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }] });
    return NextResponse.json({ reports, canManage: ["OWNER", "ADMIN"].includes(role), canWrite: ["OWNER", "ADMIN", "EDITOR"].includes(role) });
  } catch (error) { return apiFailure(error); }
}

export async function POST(request: Request) {
  try {
    const data = z.object({ template: reportTemplate.prefault({}), title: z.string().trim().min(1).max(120), prompt: z.string().max(2000).default("Summarize the dataset with an action plan"), locale: z.enum(["zh", "en"]).default("zh"), datasetId: z.string().min(1).max(100).optional(), analysisId: z.string().min(1).max(100).optional(), draft: z.boolean().optional() }).parse(await request.json());
    const { user, space } = await workspaceAccess(true);
    if (user.demo) {
      if (data.analysisId || data.datasetId) throw new ApiError(404, "Demo report has no saved data source / 演示报告没有已保存的数据来源");
      const result = runDemoAgent(data.prompt, data.locale);
      const title = data.title.replace(/\s+/g, " ").replace(/[\\`*_{}\[\]<>#|~]/g, "\\$&");
      const heading = data.locale === "zh" ? "摘要 · 模拟演示数据" : "Executive summary · simulated data";
      return NextResponse.json({ markdown: `# ${title}\n\n## ${heading}\n\n${result.answer}`, mode: "demo" });
    }
    const actor = { userId: user.id, spaceId: space.id };
    await reviewContent(actor, data.draft || data.analysisId ? "savedText" : "aiText", "report_input", [data.title, data.template.heading, data.template.introduction, data.analysisId ? "" : data.prompt].filter(Boolean).join("\n"), request.signal);
    const source = data.analysisId ? await workspaceAnalysis(space.id, data.analysisId, data.datasetId) : null;
    let datasetId = source?.dataset.id ?? data.datasetId;
    const revision = !source && datasetId ? await prisma.dataset.findFirst({ where: { id: datasetId, spaceId: space.id }, select: { updatedAt: true } }) : null;
    if (!source && datasetId && !revision) throw new ApiError(404, "Dataset not found / 未找到数据集");
    const key = JSON.stringify(["verified-report", revision?.updatedAt, data.title, data.datasetId, data.analysisId, data.prompt, data.locale, data.draft, data.template]);
    const replay = datasetId && !source && !data.draft ? await approvedModerationReplay<{ markdown: string; type: string; analysis?: Prisma.InputJsonValue }>(actor, "report_output", key) : null;
    let content: { markdown: string; type: string; analysisId?: string; analysis?: Prisma.InputJsonValue } = { markdown: "", type: data.prompt };
    if (source) {
      content = { markdown: evidenceReport(data.title, data.locale, source, data.template), analysisId: source.id, type: source.prompt };
    } else if (replay) {
      content = replay;
    } else if (!data.draft) {
      const analysis = await runAgent(space.id, data.prompt, data.locale, data.datasetId, undefined, undefined, request.signal);
      datasetId = analysis.datasetId;
      const markdown = evidenceReport(data.title, data.locale, { prompt: data.prompt, answer: analysis.answer, result: analysis, dataset: { id: datasetId, name: analysis.source.name } }, data.template);
      content = { markdown, analysis: analysis as unknown as Prisma.InputJsonValue, type: data.prompt };
    }
    if (data.draft && !source) content.markdown = [plain(data.template.introduction), data.template.heading && "## " + plain(data.template.heading)].filter(Boolean).join("\n\n");
    if (content.markdown.length > 200000) throw new ApiError(413, "Choose fewer evidence rows / 请减少模板展示行数");
    if (content.markdown) await reviewContent(actor, "aiText", "report_output", content.markdown, request.signal, data.datasetId || data.analysisId ? { key, data: content } : undefined);
    const { report, version } = await prisma.$transaction(async (transaction) => {
      const saved = await transaction.report.create({ data: { title: data.title, locale: data.locale, datasetId, userId: user.id, spaceId: space.id, format: "markdown", content: { ...content, template: data.template } } });
      const version = await transaction.reportVersion.create({ data: { reportId: saved.id, number: 1, content: { ...content, template: data.template } } });
      return { report: saved, version };
    });
    await audit(user.id, space.id, "report.create", { id: report.id, ...(source ? { analysisId: source.id } : {}) });
    return NextResponse.json({ report: reportView(report), version: reportView(version), markdown: (content as { markdown?: string }).markdown }, { status: 201 });
  } catch (error) { return apiFailure(error); }
}
