import { workspaceAccess, apiFailure } from "@/lib/access";
import { reviewContent } from "@/lib/security/moderation";
import { publicText } from "@/lib/reports/privacy";
import { NextResponse } from "next/server";
import { z } from "zod";
import { wordReport } from "@/lib/reports/word";

const schema = z.object({ title: z.string().min(1).max(120).default("社团运营月报"), prompt: z.string().max(1000).default("生成本月社团运营报告"), locale: z.enum(["zh", "en"]).default("zh"), markdown: z.string().max(200000).optional(), masked: z.boolean().default(false), format: z.enum(["markdown", "docx"]).default("markdown") });

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid export request / 导出请求无效" }, { status: 400 });
  const { format } = parsed.data;
  const markdown = parsed.data.masked ? publicText(parsed.data.markdown ?? "") : parsed.data.markdown;
  if (!markdown) return NextResponse.json({ error: "Generate or edit a report before export / 请先生成或编辑报告" }, { status: 400 });
  try {
    const { user, space } = await workspaceAccess();
    if (!user.demo) await reviewContent({ userId: user.id, spaceId: space.id }, "savedText", "report_export", markdown, request.signal);
  } catch (error) { return apiFailure(error); }
  if (format === "markdown") return new NextResponse(markdown, { headers: { "Cache-Control": "no-store", "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `attachment; filename="campuspulse-report.md"` } });
  const buffer = await wordReport(markdown, parsed.data.masked ? "Report" : parsed.data.title);
  if (!buffer) return NextResponse.json({ error: "Split large tables before exporting / 表格超过 63 列或总计 20000 个单元格，请拆分后导出" }, { status: 400 });
  return new NextResponse(buffer as BodyInit, { headers: { "Cache-Control": "no-store", "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Content-Disposition": `attachment; filename="campuspulse-report.docx"` } });
}

