import { randomUUID } from "node:crypto";
import { z } from "zod";
import { apiFailure, ApiError, audit } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { datasetContext } from "@/lib/ai/agent";
import { manager } from "@/lib/reports/manager";
import { nextRun, scheduleConfig, reportFields, validateFields } from "@/lib/reports/periodic";
import { reviewContent } from "@/lib/security/moderation";

export async function GET(request: Request) {
  try {
    const { spaceId } = await manager();
    const datasetId = new URL(request.url).searchParams.get("dataset");
    if (datasetId) {
      const { rows } = await datasetContext(spaceId, datasetId);
      return Response.json({ fields: reportFields(rows) });
    }
    const schedules = await prisma.$queryRaw`SELECT id, "datasetId", config, "nextRun", "lastError" FROM "ReportSchedule" WHERE "spaceId" = ${spaceId} ORDER BY "nextRun", id`;
    return Response.json({ schedules });
  } catch (error) { return apiFailure(error); }
}

export async function POST(request: Request) {
  try {
    const actor = await manager();
    const { datasetId, config } = z.object({ datasetId: z.string().min(1).max(100), config: scheduleConfig }).parse(await request.json());
    const { rows, dataset } = await datasetContext(actor.spaceId, datasetId);
    if (dataset.status !== "READY") throw new ApiError(409, "Dataset not ready / 数据集尚未就绪");
    validateFields(rows, config);
    await reviewContent(actor, "savedText", "report_schedule", [config.title, config.date, config.metric, config.template.heading, config.template.introduction].join("\n"), request.signal);
    const id = randomUUID();
    const due = nextRun(new Date(), config.cadence);
    await prisma.$executeRaw`INSERT INTO "ReportSchedule" (id, "spaceId", "userId", "datasetId", config, "nextRun")
      VALUES (${id}, ${actor.spaceId}, ${actor.userId}, ${datasetId}, ${JSON.stringify(config)}::jsonb, ${due})`;
    await audit(actor.userId, actor.spaceId, "report.schedule", { id, datasetId });
    return Response.json({ id, nextRun: due }, { status: 201 });
  } catch (error) { return apiFailure(error); }
}

export async function DELETE(request: Request) {
  try {
    const actor = await manager();
    const { id } = z.object({ id: z.string().uuid() }).parse(await request.json());
    await prisma.$executeRaw`DELETE FROM "ReportSchedule" WHERE id = ${id} AND "spaceId" = ${actor.spaceId}`;
    await audit(actor.userId, actor.spaceId, "report.unschedule", { id });
    return Response.json({ ok: true });
  } catch (error) { return apiFailure(error); }
}
