import { randomBytes } from "node:crypto";
import { z } from "zod";
import { ApiError, apiFailure, audit } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { reviewContent } from "@/lib/security/moderation";
import { digest, publicText } from "@/lib/reports/privacy";
import { manager } from "@/lib/reports/manager";

type Context = { params: Promise<{ id: string }> };
const headers = { "Cache-Control": "private, no-store" };

async function saved(context: Context) {
  const actor = await manager();
  const { id } = await context.params;
  const report = await prisma.report.findFirst({ where: { id, spaceId: actor.spaceId }, select: { content: true, updatedAt: true } });
  if (!report) throw new ApiError(404, "Report not found / 未找到报告");
  return { actor, id, updatedAt: report.updatedAt, preview: publicText((report.content as { markdown?: string })?.markdown ?? "") };
}

export async function GET(_: Request, context: Context) {
  try {
    const { id, preview, updatedAt } = await saved(context);
    const [active] = await prisma.$queryRaw<{ expiresAt: Date }[]>`SELECT "expiresAt" FROM "ReportShare" WHERE "reportId" = ${id} AND "expiresAt" > now()`;
    return Response.json({ preview, updatedAt, expiresAt: active?.expiresAt }, { headers });
  } catch (error) { return apiFailure(error); }
}

export async function POST(request: Request, context: Context) {
  try {
    const { id, actor, preview, updatedAt } = await saved(context);
    const { days, confirmed } = z.object({ days: z.union([z.literal(1), z.literal(7), z.literal(30)]), confirmed: z.string().min(1).max(200000) }).parse(await request.json());
    if (preview !== confirmed) throw new ApiError(409, "Refresh the preview / 请刷新预览");
    await reviewContent(actor, "savedText", "report_share", preview, request.signal);
    const token = randomBytes(32).toString("base64url");
    const [share] = await prisma.$queryRaw<{ expiresAt: Date }[]>`
      INSERT INTO "ReportShare" ("reportId", "userId", "tokenHash", snapshot, "expiresAt")
      SELECT id, ${actor.userId}, ${digest(token)}, ${preview}, now() + ${days}::int * interval '1 day'
      FROM "Report" WHERE id = ${id} AND "spaceId" = ${actor.spaceId} AND "updatedAt" = ${updatedAt}
      ON CONFLICT ("reportId") DO UPDATE SET "userId" = EXCLUDED."userId", "tokenHash" = EXCLUDED."tokenHash",
        snapshot = EXCLUDED.snapshot, "expiresAt" = EXCLUDED."expiresAt" RETURNING "expiresAt"`;
    if (!share) throw new ApiError(409, "Report changed / 报告已更新");
    await audit(actor.userId, actor.spaceId, "report.share", { id, days });
    return Response.json({ path: "/shared-report#" + token, ...share }, { headers });
  } catch (error) { return apiFailure(error); }
}

export async function DELETE(_: Request, context: Context) {
  try {
    const actor = await manager();
    const { id } = await context.params;
    await prisma.$executeRaw`DELETE FROM "ReportShare" s USING "Report" r WHERE s."reportId" = r.id AND r.id = ${id} AND r."spaceId" = ${actor.spaceId}`;
    await audit(actor.userId, actor.spaceId, "report.revoke", { id });
    return Response.json({ ok: true });
  } catch (error) { return apiFailure(error); }
}
