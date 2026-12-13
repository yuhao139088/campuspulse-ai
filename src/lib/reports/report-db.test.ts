import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { it, expect, vi } from "vitest";
import { ApiError } from "@/lib/errors";
import { nextRun } from "./periodic";

const local = createRequire(import.meta.url);
const available = ["@electric-sql/pglite", "@electric-sql/pglite-socket"].every(name => {
  try { return Boolean(local.resolve(name)); } catch { return false; }
});

// Optional integration harness shared with the local smoke tools. Never connect to the app database.
it.skipIf(!available)("executes report SQL, revocation, expiry, review and due-job transactions in memory", async () => {
  const db = await local("@electric-sql/pglite").PGlite.create();
  const socket = new (local("@electric-sql/pglite-socket").PGLiteSocketServer)({ db, port: 0, host: "127.0.0.1" });
  await socket.start();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: "postgresql://" + socket.getServerConn() + "/test", max: 1 }) });
  const access = vi.fn().mockResolvedValue({ user: { id: "u" }, space: { id: "s" } });
  const review = vi.fn();
  vi.doMock("@/lib/prisma", () => ({ prisma }));
  vi.doMock("@/lib/access", () => ({ workspaceAccess: access, audit: vi.fn(), ApiError,
    apiFailure: (e: Error) => { if (!(e instanceof ApiError)) throw e; return new Response(null, { status: e.status }); } }));
  vi.doMock("@/lib/security/moderation", () => ({ reviewContent: review }));
  const url = "http://localhost/";
  const post = (body: unknown) => new Request(url, { method: "POST", body: JSON.stringify(body) });
  try {
    await db.exec(`
      CREATE TABLE "User"(id text primary key, disabled boolean default false, "globalRole" text default 'USER');
      CREATE TABLE "Space"(id text primary key);
      CREATE TABLE "Membership"("spaceId" text, "userId" text, role text);
      CREATE TYPE "DatasetStatus" AS ENUM ('READY');
      CREATE TABLE "Dataset"(id text primary key, "spaceId" text, "updatedAt" timestamp(3), status "DatasetStatus" default 'READY');
      CREATE TABLE "Report"(id text primary key, "spaceId" text, "userId" text, "datasetId" text, title text, locale text, format text, content jsonb, "updatedAt" timestamp(3), "createdAt" timestamp(3) default now());
      CREATE TABLE "ReportVersion"(id text primary key, "reportId" text, number integer, content jsonb, "createdAt" timestamp(3) default now());
      INSERT INTO "User" (id) VALUES ('u');
      INSERT INTO "Space" VALUES ('s');
      INSERT INTO "Membership" VALUES ('s','u','OWNER');
      INSERT INTO "Dataset" VALUES ('d','s','2026-01-01','READY');
      INSERT INTO "Report" (id,"spaceId",content,"updatedAt") VALUES ('r','s','{"markdown":"Hello a@example.test"}','2026-01-01');`);
    await db.exec(readFileSync("prisma/migrations/20261212233500_report_automation/migration.sql", "utf8"));
    const share = await import("@/app/api/reports/[id]/share/route");
    const read = (await import("@/app/shared-report/read/route")).POST;
    const ctx = { params: Promise.resolve({ id: "r" }) };
    const { preview } = await (await share.GET(post({}), ctx)).json();
    expect(preview).not.toContain("@");
    expect(access).toHaveBeenCalledWith(true, true);
    const publish = () => share.POST(post({ days: 1, confirmed: preview }), ctx);
    review.mockRejectedValueOnce(new ApiError(409, "held"));
    expect((await publish()).status).toBe(409);
    const link = async () => (await (await publish()).json()).path.split("#")[1];
    const view = (key: string) => read(new Request(url, { method: "POST", headers: { Authorization: "Bearer " + key } }));
    const old = await link();
    expect(await (await view(old)).text()).toBe(preview);
    const active = await link();
    expect((await view(old)).status).toBe(404);
    await prisma.$executeRaw`UPDATE "User" SET disabled = true`;
    expect((await view(active)).status).toBe(404);
    await prisma.$executeRaw`UPDATE "User" SET disabled = false`;
    await share.DELETE(post({}), ctx);
    expect((await view(active)).status).toBe(404);
    const expired = await link();
    await prisma.$executeRaw`UPDATE "ReportShare" SET "expiresAt" = now()`;
    expect((await view(expired)).status).toBe(404);

    const evidence = await import("@/app/api/reports/[id]/evidence/route");
    const rows = Array.from({ length: 120 }, (_, n) => n + 1);
    await prisma.report.update({ where: { id: "r" }, data: { datasetId: "d", content: { rows } } });
    const page = await evidence.GET(new Request(url + "?page=2"), ctx);
    expect(await page.json()).toMatchObject({ rows: rows.slice(100), stored: 120 });
    access.mockResolvedValueOnce({ user: { id: "u" }, space: { id: "other" } });
    expect((await share.GET(post({}), ctx)).status).toBe(404);
    const exportReport = (await import("@/app/api/reports/export/route")).POST;
    const md = await exportReport(post({ markdown: "Hello a@example.test", masked: true }));
    expect(await md.text()).toBe(preview);
    const doc = await exportReport(post({ markdown: "## Hello", format: "docx" }));
    expect(new Uint8Array(await doc.arrayBuffer()).slice(0,2)).toEqual(new Uint8Array([80,75]));

    const due = new Date(nextRun(new Date(), "weekly").getTime() - 7 * 86400000);
    const date = new Date(due.getTime() - 86400000).toISOString().slice(0,10);
    vi.doMock("@/lib/ai/agent", () => ({ datasetContext: async () => ({ rows: [{ date }], dataset: { status: "READY", updatedAt: new Date("2026-01-01") } }) }));
    const schedules = await import("@/app/api/reports/schedules/route");
    const run = (await import("@/app/internal/report-runs/route")).POST;
    const auth = randomBytes(32).toString("hex");
    vi.stubEnv("REPORT_CRON_SECRET", auth);
    const tick = () => run(new Request(url, { method: "POST", headers: { Authorization: "Bearer " + auth } }));
    expect((await run(post({}))).status).toBe(401);
    const schedule = await schedules.POST(post({ datasetId: "d", config: { locale: "zh", title: "测试", cadence: "weekly", date: "date" } }));
    expect(schedule.status).toBe(201);
    await prisma.$executeRaw`UPDATE "ReportSchedule" SET "nextRun" = ${due}`;
    review.mockRejectedValueOnce(new ApiError(409, "held"));
    expect((await tick()).status).toBe(503);
    expect(await prisma.reportVersion.count()).toBe(0);
    await prisma.$executeRaw`UPDATE "ReportSchedule" SET "retryAt" = NULL`;
    expect(await (await tick()).json()).toMatchObject({ created: 1, failed: 0 });
    expect(await (await tick()).json()).toMatchObject({ created: 0 });
    expect(await prisma.reportVersion.count()).toBe(1);
  } finally {
    vi.unstubAllEnvs();
    await prisma.$disconnect();
    await socket.stop();
    await db.close();
  }
}, 30000);
