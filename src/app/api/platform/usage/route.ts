import { apiFailure, platformAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { meterDay } from "@/lib/ai/meter";
export async function GET() {
  try {
    await platformAccess();
    const day = meterDay();
    const rows = await prisma.$queryRaw`SELECT "model", SUM("calls")::int AS calls, SUM("responses")::int AS responses,
      SUM("metered")::int AS metered, SUM("priced")::int AS priced, SUM("estimated")::float8 AS estimated,
      SUM("input")::float8 AS input, SUM("output")::float8 AS output
      FROM "AiMeter" WHERE "day" BETWEEN ${day}::date - 29 AND ${day}::date
      GROUP BY "model" ORDER BY calls DESC, "model"`;
    return Response.json({ rows }, {headers:{"Cache-Control":"private, no-store"}});
  } catch (error) { return apiFailure(error); }
}
