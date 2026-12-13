import { prisma } from "@/lib/prisma";
import { digest } from "@/lib/reports/privacy";

export async function POST(request: Request) {
  const token = request.headers.get("Authorization")?.match(/^Bearer ([\w-]{43})$/)?.[1];
  const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex", "Content-Type": "text/plain; charset=utf-8" };
  const [share] = token ? await prisma.$queryRaw<{ snapshot: string }[]>`
    SELECT s.snapshot FROM "ReportShare" s
    JOIN "Report" r ON r.id = s."reportId"
    JOIN "User" u ON u.id = s."userId"
    LEFT JOIN "Membership" m ON m."userId" = u.id AND m."spaceId" = r."spaceId"
    WHERE s."tokenHash" = ${digest(token)} AND s."expiresAt" > now()
      AND NOT u.disabled AND (u."globalRole" = 'ADMIN' OR m.role IN ('OWNER','ADMIN'))` : [];
  return new Response(share?.snapshot ?? "", { headers, status: share ? 200 : 404 });
}
