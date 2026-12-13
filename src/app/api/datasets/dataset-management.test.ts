import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import * as XLSX from "xlsx";
import { ApiError } from "@/lib/errors";

const actor = { user: { id: "u", demo: false }, space: { id: "s", settings: {} }, role: "EDITOR" };
const review = vi.fn();
const guard = vi.fn();
vi.mock("@/lib/dataset-limit", () => ({ guardDatasetLimit: (...args: unknown[]) => guard(...args) }));
vi.mock("@/lib/access", async () => ({
  ApiError: (await import("@/lib/errors")).ApiError, audit: vi.fn(),
  workspaceAccess: async (write: boolean) => {
    if (write && actor.role !== "EDITOR") throw new ApiError(403, "read only");
    return actor;
  },
  apiFailure: (err: unknown) => {
    if (err instanceof ApiError) return Response.json({ error: err.message }, { status: err.status });
    throw err;
  },
}));
vi.mock("@/lib/security/moderation", () => ({ reviewContent: (...args: unknown[]) => review(...args) }));
vi.mock("@/lib/system-config", () => ({ uploadConfig: async () => ({ maxRows: 20000 }) }));

// Optional local test tools used by the existing database smoke scripts.
const local = createRequire(import.meta.url);
const available = ["@electric-sql/pglite", "@electric-sql/pglite-socket"].every(name => {
  try { local.resolve(name); return true; } catch { return false; }
});
let close: (() => Promise<void>) | undefined;
let routes: typeof import("./[id]/route");
let excel: typeof import("./[id]/excel/route");
let trash: typeof import("./trash/route");
let client: typeof import("@/lib/prisma").prisma;
const ctx = { params: Promise.resolve({ id: "d" }) };
const req = (query = "") => new Request("http://localhost/api/datasets/d" + query);
const body = (data: unknown) => new Request(req(), { method: "PUT", body: JSON.stringify(data) });
const change = { action: "edit", version: 1, edits: [{ row: 0, field: "qty", value: " 33 " }], removed: [1], added: [{ title: "=2+3", qty: "5" }] };

beforeAll(async () => {
  if (!available) return;
  const [pg, server] = await Promise.all(["@electric-sql/pglite", "@electric-sql/pglite-socket"].map(name => import(name)));
  const db = await pg.PGlite.create();
  const socket = new server.PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 5 });
  for (const entry of (await readdir("prisma/migrations", { withFileTypes: true })).filter(e => e.isDirectory()).sort((a,b) => a.name.localeCompare(b.name))) {
    await db.exec(await readFile("prisma/migrations/" + entry.name + "/migration.sql", "utf8"));
  }
  await db.exec(`
    INSERT INTO "User"(id,name,email,"globalRole","updatedAt") VALUES('u','Test','test@example.test','USER',now());
    INSERT INTO "Space"(id,name,slug,type,"updatedAt") VALUES('s','Test','s','PERSONAL',now());
    INSERT INTO "Dataset"(id,name,"spaceId","ownerId","sourceType","rowCount","columnCount","updatedAt","objectKey","healthScore")
      VALUES('d','样本.csv','s','u','CSV',2,2,now(),'original',100);
    INSERT INTO "Evidence"(id,"datasetId",kind,label,content) VALUES('e','d','TABLE','table','{"columns":["title","qty"],"rows":[{"title":"a","qty":2},{"title":"b","qty":4}],"profile":{"qualityScore":100}}');
    INSERT INTO "Analysis"(id,"datasetId","userId",prompt,answer) VALUES('a','d','u','p','answer');
    INSERT INTO "Report"(id,title,"userId","spaceId","datasetId",content,"updatedAt") VALUES('r','Test','u','s','d','{}',now());
  `);
  await socket.start();
  vi.stubEnv("DATABASE_URL", "postgresql://" + socket.getServerConn() + "/test");
  close = async () => { await client?.$disconnect(); await socket.stop(); await db.close(); };
  client = (await import("@/lib/prisma")).prisma;
  routes = await import("./[id]/route");
  excel = await import("./[id]/excel/route");
  trash = await import("./trash/route");
}, 30000);
afterAll(async () => { await close?.(); vi.unstubAllEnvs(); });

it.skipIf(!available)("rejects unauthorized, wrong-space and unapproved changes before writing", async () => {
  actor.role = "VIEWER";
  expect((await routes.PUT(body(change), ctx)).status).toBe(403);
  expect((await routes.DELETE(req(), ctx)).status).toBe(403);
  actor.role = "EDITOR";
  actor.space.id = "other";
  expect((await routes.PUT(body(change), ctx)).status).toBe(404);
  expect((await excel.GET(req("?version=1"), ctx)).status).toBe(404);
  actor.space.id = "s";
  review.mockRejectedValueOnce(new ApiError(422, "held"));
  expect((await routes.PUT(body(change), ctx)).status).toBe(422);
  expect(await client.auditLog.count()).toBe(0);
});

it.skipIf(!available)("edits, exports literal strings, rolls back, trashes and restores the original links", async () => {
  expect(await (await routes.PUT(body(change), ctx)).json()).toMatchObject({ version: 2, rowCount: 2 });
  expect((await routes.PUT(body(change), ctx)).status).toBe(409);
  const past = await (await routes.GET(req("?page=1&version=1"), ctx)).json();
  expect(past.dataset.evidence[0].content.rows[1]).toEqual({ title: "b", qty: 4 });
  expect(past.latest).toBe(2);
  const file = await excel.GET(req("?version=2"), ctx);
  const sheet = XLSX.read(await file.arrayBuffer(), { type: "array" }).Sheets.Data;
  expect(sheet.A3).toMatchObject({ t: "s", v: "=2+3" });
  expect(sheet.A3.f).toBeUndefined();
  expect(sheet.B2.v).toBe("33");
  const rollback = await routes.PUT(body({ action: "rollback", version: 2, target: 1 }), ctx);
  expect(await rollback.json()).toMatchObject({ version: 3 });
  await client.$executeRaw`INSERT INTO "ReportSchedule"(id,"spaceId","userId","datasetId",config,"nextRun")
    VALUES ('schedule','s','u','d','{}',now())`;
  expect((await routes.DELETE(req(), ctx)).status).toBe(409);
  expect(await client.$executeRaw`DELETE FROM "ReportSchedule" WHERE id='schedule'`).toBe(1);
  expect((await routes.DELETE(req(), ctx)).status).toBe(200);
  expect(await client.dataset.count()).toBe(0);
  expect((await client.analysis.findFirst())?.datasetId).toBeNull();
  expect((await client.report.findFirst())?.datasetId).toBeNull();
  expect((await (await trash.GET()).json()).items).toMatchObject([{ id: "d" }]);
  actor.space.id = "other";
  expect((await routes.POST(body({ action: "restore" }), ctx)).status).toBe(404);
  actor.space.id = "s";
  guard.mockRejectedValueOnce(new ApiError(409, "quota"));
  expect((await routes.POST(body({ action: "restore" }), ctx)).status).toBe(409);
  expect(guard).toHaveBeenCalledWith(expect.anything(), "u");
  expect(await client.dataset.count()).toBe(0);
  expect((await routes.POST(body({ action: "restore" }), ctx)).status).toBe(200);
  expect((await client.analysis.findFirst())?.datasetId).toBe("d");
  expect((await client.report.findFirst())?.datasetId).toBe("d");
  const restored = await (await routes.GET(req("?page=1"), ctx)).json();
  expect(restored.dataset.evidence[0].content.rows).toEqual(past.dataset.evidence[0].content.rows);
  expect(restored.dataset.objectKey).toBe("original");
  expect(restored.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
  expect((await (await trash.GET()).json()).items).toEqual([]);
  expect(await client.auditLog.count()).toBe(4);
  // Another editor commits while the first request is waiting for moderation.
  review.mockImplementationOnce(async () => {
    const next = await routes.PUT(body({ action: "edit", version: 3, added: [{ title: "winner" }] }), ctx);
    expect(next.status).toBe(200);
  });
  expect((await routes.PUT(body({ ...change, version: 3 }), ctx)).status).toBe(409);
  const winner = await (await routes.GET(req("?page=1"), ctx)).json();
  expect(winner.version).toBe(4);
  expect(winner.dataset.evidence[0].content.rows[2].title).toBe("winner");
}, 20000);
