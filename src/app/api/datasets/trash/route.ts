import { workspaceAccess, apiFailure } from "@/lib/access";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const { user, space } = await workspaceAccess(true);
    const items = user.demo ? [] : await prisma.$queryRaw`
      SELECT "datasetId" AS id, dataset->>'name' AS name, (dataset->>'rowCount')::int AS "rowCount", "deletedAt"
      FROM "DatasetTrash" WHERE "spaceId" = ${space.id} ORDER BY "deletedAt" DESC, "datasetId"`;
    return Response.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiFailure(error); }
}
