import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { audit, ApiError } from "@/lib/access";
import { datasetContext } from "@/lib/ai/agent";
import { reviewContent } from "@/lib/security/moderation";
import { nextRun, periodicReport, scheduleConfig } from "@/lib/reports/periodic";

type Job = { id: string; spaceId: string; datasetId: string; userId: string; nextRun: Date; config: unknown };

async function run(job: Job, signal: AbortSignal) {
  const { id, userId, spaceId, datasetId } = job;
  const config = scheduleConfig.parse(job.config);
  const { rows, dataset, version } = await datasetContext(spaceId, datasetId);
  if (dataset.status !== "READY") throw new ApiError(409, "Dataset not ready");
  const { title, markdown, rows: evidence } = periodicReport(rows, datasetId, job.nextRun, config, version);
  await reviewContent({ userId, spaceId }, "savedText", "report_schedule_output", markdown, signal);
  signal.throwIfAborted();
  const reportId = await prisma.$transaction(async tx => {
    // Guard against cancellation, concurrent runners, role changes and dataset edits during review.
    const claimed = await tx.$executeRaw`
      UPDATE "ReportSchedule" s SET "nextRun" = ${nextRun(job.nextRun, config.cadence)}, "lastError" = NULL, "retryAt" = NULL
      FROM "User" u, "Dataset" d
      WHERE s.id = ${id} AND s."nextRun" = ${job.nextRun}
        AND u.id = s."userId" AND NOT u.disabled AND d.id = s."datasetId" AND d."spaceId" = s."spaceId"
        AND d."updatedAt" = ${dataset.updatedAt} AND (u."globalRole" = 'ADMIN' OR EXISTS (
          SELECT 1 FROM "Membership" m WHERE m."userId" = u.id AND m."spaceId" = s."spaceId" AND m.role IN ('OWNER','ADMIN')))`;
    if (!claimed) return null;
    const content = { sourceVersion: version, markdown, rows: evidence, field: config.metric, template: config.template, scheduleId: id, due: job.nextRun.toISOString() };
    const report = await tx.report.create({ data: { userId, spaceId, datasetId, title, locale: config.locale, format: "markdown", content } });
    await tx.reportVersion.create({ data: { reportId: report.id, number: 1, content } });
    return report.id;
  });
  if (reportId) await audit(userId, spaceId, "report.scheduled", { id, reportId });
  return Boolean(reportId);
}

export async function POST(request: Request) {
  const secret = process.env.REPORT_CRON_SECRET;
  const auth = Buffer.from(request.headers.get("authorization") ?? "");
  const required = Buffer.from("Bearer " + secret);
  if (!secret || secret.length < 32 || auth.length !== required.length || !timingSafeEqual(auth, required)) return new Response(null, { status: 401 });
  const jobs = await prisma.$queryRaw<Job[]>`
    SELECT s.* FROM "ReportSchedule" s JOIN "User" u ON u.id = s."userId"
    WHERE s."nextRun" <= now() AND (s."retryAt" IS NULL OR s."retryAt" <= now())
      AND NOT u.disabled AND (u."globalRole" = 'ADMIN' OR EXISTS (
        SELECT 1 FROM "Membership" m WHERE m."userId" = u.id AND m."spaceId" = s."spaceId" AND m.role IN ('OWNER','ADMIN')))
    ORDER BY s."nextRun", s.id LIMIT 10`;
  let created = 0, failed = 0;
  for (const job of jobs) {
    try {
      if (await run(job, request.signal)) created++;
    } catch (error) {
      const reason = error instanceof ApiError ? error.message.match(/CP-[0-9A-F]{18}/)?.[0] ?? "check" : "retry";
      await prisma.$executeRaw`UPDATE "ReportSchedule" SET "lastError" = ${reason}, "retryAt" = now() + interval '30 minutes'
        WHERE id = ${job.id} AND "nextRun" = ${job.nextRun}`;
      failed++;
    }
  }
  await prisma.$executeRaw`DELETE FROM "ReportShare" WHERE "expiresAt" <= now()`;
  return Response.json({ due: jobs.length, created, failed }, { status: failed ? 503 : 200 });
}
