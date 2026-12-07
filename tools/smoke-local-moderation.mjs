import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { cp, readFile, readdir } from "node:fs/promises";
import { once } from "node:events";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { encode } from "next-auth/jwt";

const secret = "isolated-local-moderation-smoke";
const appPort = Number(process.env.CAMPUSPULSE_SMOKE_PORT ?? 3395);
const appUrl = `http://127.0.0.1:${appPort}`;
const adminId = "fixture-admin";
const userId = "fixture-user";
const datasetId = "fixture-attendance";
const db = await PGlite.create();
const socket = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1" });
let app;
let output = "";
let classifierRequests = 0;
const objects = new Map();
const provider = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const path = new URL(request.url, "http://localhost").pathname;
  if (path.startsWith("/fixtures/")) {
    if (request.method === "PUT") {
      objects.set(path, { body, contentType: request.headers["content-type"] });
      response.writeHead(200).end();
      return;
    }
    const entry = objects.get(path);
    if (!entry) { response.writeHead(404).end(); return; }
    response.writeHead(200, { "Content-Type": entry.contentType, "Content-Length": entry.body.length }).end(entry.body);
    return;
  }
  const input = JSON.parse(body);
  const content = input.messages.at(-1).content;
  const moderation = input.messages[0]?.content.startsWith("You classify");
  if (moderation) classifierRequests++;
  const result = moderation
    ? { decision: typeof content === "string" && content.includes("FIXTURE_FOR_MANUAL_REVIEW") ? "review" : "allow" }
    : { text: "社团签到 27", fields: { table: [{ attendance: "21" }, { attendance: "3" }] } };
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
});

async function token(id) {
  return await encode({ secret, token: { sub: id, authVersion: 0, name: id, email: id + "@example.test" }, maxAge: 600 });
}
async function call(id, path, data, method = data ? "POST" : "GET") {
  return await fetch(appUrl + path, {
    method, headers: { "Content-Type": "application/json", Cookie: "next-auth.session-token=" + await token(id) },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
}
function checked(response, status) {
  assert.equal(response.status, status, `${response.url}: expected HTTP ${status}`);
  return response;
}
try {
  const migrations = (await readdir("prisma/migrations", { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  for (const migration of migrations) await db.exec(await readFile(`prisma/migrations/${migration}/migration.sql`, "utf8"));
  await db.exec(`
    INSERT INTO "User" ("id","name","email","globalRole","updatedAt") VALUES
      ('fixture-admin','审核测试管理员','fixture-admin@example.test','ADMIN',NOW()),
      ('fixture-user','审核测试成员','fixture-user@example.test','USER',NOW());
    INSERT INTO "Space" ("id","name","slug","type","updatedAt") VALUES
      ('fixture-space','社团测试空间','personal-fixture-user','PERSONAL',NOW());
    INSERT INTO "Membership" ("id","userId","spaceId","role") VALUES ('fixture-membership','fixture-user','fixture-space','OWNER');
    INSERT INTO "Dataset" ("id","name","spaceId","ownerId","sourceType","rowCount","columnCount","updatedAt") VALUES
      ('fixture-attendance','社团签到记录.csv','fixture-space','fixture-user','CSV',58,2,NOW());
  `);
  const rows = Array.from({ length: 58 }, (_, index) => ({ month: "2026-10", attendance: index + 1 }));
  await db.query('INSERT INTO "Evidence" ("id","datasetId","kind","label","content") VALUES ($1,$2,$3,$4,$5::jsonb)',
    ["fixture-evidence", datasetId, "TABLE", "Fixture", JSON.stringify({ columns: ["month", "attendance"], rows })]);
  await socket.start();
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  await cp("public", ".next/standalone/public", { recursive: true });
  await cp(".next/static", ".next/standalone/.next/static", { recursive: true });
  app = spawn(process.execPath, [".next/standalone/server.js"], { env: {
    ...process.env, DATABASE_URL: `postgresql://test:test@${socket.getServerConn()}/test`, DEMO_AUTH_ENABLED: "false",
    NEXTAUTH_SECRET: secret, NEXTAUTH_URL: appUrl, HOSTNAME: "127.0.0.1", PORT: String(appPort),
    CARBON_AI_BASE_URL: `http://127.0.0.1:${provider.address().port}`, CARBON_AI_API_KEY: "fixture", CARBON_AI_MODEL: "fixture",
    CARBON_AI_VISION_MODEL: "fixture-vision", S3_ENDPOINT: `http://127.0.0.1:${provider.address().port}`, S3_BUCKET: "fixtures",
    S3_ACCESS_KEY: "fixture-storage", S3_SECRET_KEY: "fixture-storage-secret",
  }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", (chunk) => { output = (output + chunk).slice(-4500); });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (app.exitCode !== null) throw new Error("Local app stopped during startup");
    if (await fetch(appUrl).then((response) => response.ok).catch(() => false)) break;
    if (attempt === 99) throw new Error("Local app did not start");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const settings = { enabled: true, provider: "ai", endpoint: "", aiText: true, savedText: true, imageText: false, imageFile: false, failClosed: true, timeout: 8 };
  await checked(await call(adminId, "/api/platform/config", { section: "moderation", value: settings }, "PUT"), 200);
  await checked(await call(adminId, "/api/platform/config", { action: "moderation_test" }), 200);
  const title = "FIXTURE_FOR_MANUAL_REVIEW";
  const held = await checked(await call(userId, "/api/tasks", { title }), 409).json();
  const id = held.error.match(/CP-[0-9A-F]{18}/)?.[0];
  assert.ok(id);
  await checked(await call(userId, "/api/platform/moderation?id=" + id), 403);
  assert.equal((await checked(await call(userId, "/api/moderation/status?id=" + id), 200).json()).status, "PENDING");
  assert.equal((await checked(await call(adminId, "/api/platform/moderation?id=" + id), 200).json()).entry.content.text, title);
  await checked(await call(adminId, "/api/platform/moderation", { id, status: "APPROVED" }, "PATCH"), 200);
  await checked(await call(adminId, "/api/platform/moderation", { id, status: "REJECTED" }, "PATCH"), 409);
  await checked(await call(userId, "/api/tasks", { title }), 201);
  assert.equal((await db.query('SELECT COUNT(*)::int AS count FROM "ActionTask"')).rows[0].count, 1);
  const dataset = await checked(await call(userId, `/api/datasets/${datasetId}?page=2`), 200).json();
  assert.equal(dataset.dataset.evidence[0].content.rows.length, 8);
  assert.equal(dataset.dataset.evidence[0].content.rows.at(-1).attendance, 58);
  await checked(await call(adminId, `/api/datasets/${datasetId}?page=2`), 404);
  assert.equal(classifierRequests, 2);
  const stored = (await db.query('SELECT "content" FROM "ModerationCase"')).rows[0].content;
  assert.ok(stored && !stored.includes(title));

  const analysis = await checked(await call(userId, "/api/ai/analyze", { datasetId, prompt: "10 月签到总数是多少？", locale: "zh" }), 200).json();
  assert.equal(analysis.period.periods[0].total, 1711);
  const report = await checked(await call(userId, "/api/reports", { title: "签到复盘", datasetId, analysisId: analysis.id, locale: "zh" }), 201).json();
  assert.equal(report.report.content.analysisId, analysis.id);
  assert.match(report.markdown, /1711/);
  const reports = await checked(await call(userId, "/api/reports"), 200).json();
  assert.equal(reports.reports[0].content, undefined);

  const image = await readFile("data/test-materials/07-ocr-workshop.png");
  const form = new FormData();
  form.set("file", new File([image], "fixture.png", { type: "image/png" }));
  const imported = await checked(await fetch(appUrl + "/api/import", {
    method: "POST", headers: { Cookie: "next-auth.session-token=" + await token(userId) }, body: form,
  }), 201).json();
  assert.equal(imported.dataset.status, "PROCESSING");
  const photoUrl = "/api/datasets/" + imported.dataset.id;
  await checked(await call(userId, photoUrl, { edits: [{ row: 0, field: "attendance", value: "27" }], removed: [1], added: [{ attendance: "13" }] }, "PATCH"), 200);
  const corrected = await checked(await call(userId, photoUrl + "?page=1"), 200).json();
  assert.equal(corrected.dataset.status, "READY");
  assert.deepEqual(corrected.dataset.evidence[0].content.rows, [{ attendance: "27" }, { attendance: "13" }]);
  const original = await checked(await call(userId, photoUrl + "/download?preview=1"), 200).arrayBuffer();
  assert.deepEqual(Buffer.from(original), image);
  console.log(`Passed ${migrations.length} migrations, scoped AI moderation, manual approval and replay, PostgreSQL paging, verified report reuse, and upload/OCR/correction/download with local provider fixtures.`);
} catch (error) {
  console.error(output);
  throw error;
} finally {
  if (app) app.kill();
  provider.close();
  await socket.stop().catch(() => undefined);
  await db.close();
}
