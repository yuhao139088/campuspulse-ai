import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { cp, readFile, readdir, writeFile } from "node:fs/promises";
import { once } from "node:events";
import * as XLSX from "xlsx";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { encode } from "next-auth/jwt";
import { chromium, expect } from "@playwright/test";

const secret = "isolated-local-moderation-smoke";
const appPort = Number(process.env.CAMPUSPULSE_SMOKE_PORT ?? 3395);
const appUrl = `http://127.0.0.1:${appPort}`;
const adminId = "fixture-admin";
const userId = "fixture-user";
const datasetId = "fixture-attendance";
const offlinePrompt = "FIXTURE_FOR_OFFLINE_REVIEW";
const workbook = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["name"], ["Sample"]]), "报名");
XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["attendance"], [43]]), "签到");
const workbookBytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
const db = await PGlite.create();
const socket = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
let app;
let output = "";
let classifierRequests = 0;
let holdImageUpload = false;
let holdImageText = false;
let holdCorrection = false;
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
  if (moderation && content === offlinePrompt) { response.writeHead(503).end(); return; }
  const result = moderation
    ? { decision: (Array.isArray(content) && holdImageUpload) || (typeof content === "string" && (content.includes("FIXTURE_FOR_MANUAL_REVIEW") || (holdImageText && content.includes("社团签到 27")) || (holdCorrection && content === "27\n13"))) ? "review" : "allow" }
    : { text: "社团签到 27", fields: { table: [{ attendance: "21" }, { attendance: "3" }] } };
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
});

async function workspacePage(browser, accountId = userId, hasTouch = false) {
  const page = await browser.newPage({ hasTouch, viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  await page.context().addCookies([{ name: "next-auth.session-token", value: await token(accountId), url: appUrl }]);
  // PGlite multiplexes one PostgreSQL session, so serialize the browser's API requests.
  let pending = Promise.resolve();
  await page.route("**/api/**", (route) => {
    pending = pending.then(async () => {
      try { await route.fulfill({ response: await route.fetch() }); }
      catch (error) {
        if (!(error instanceof Error) || !/Route is already handled|Fetch response has been disposed|Target page, context or browser has been closed/.test(error.message)) throw error;
      }
    });
    return pending;
  });
  return page;
}

async function closeWorkspacePage(page) {
  await page.unrouteAll({ behavior: "wait" });
  await page.close();
}

async function checkAccount(page, path, expected) {
  // Fixture tokens deliberately carry an old name. Both HTML and hydrated UI must use the database name.
  const response = await page.goto(appUrl + path);
  const html = await response.text();
  assert.match(html, /class="nav-list"[^>]*>[\s\S]*?href="\/admin"[^>]*>[\s\S]*?<\/nav>/);
  assert.doesNotMatch(html.match(/<nav class="nav-list".*?<\/nav>/s)?.[0] ?? "", /href="\/settings"/);
  assert.equal(html.match(/class="user-name"[^>]*>([^<]*)</)?.[1], expected, "Initial account on " + path);
  await expect(page.locator(".user-chip .user-name")).toHaveText(expected);
}

async function checkPlatformForms(page) {
  const sections = ["site", "auth", "email", "sms", "captcha", "ai", "uploads", "users", "audit", "moderation"];
  const nav = page.locator(".system-console-nav");
  await expect(nav.getByRole("button")).toHaveCount(sections.length);
  for (const locale of ["en", "zh"]) {
    await page.evaluate(lang => localStorage.setItem("campuspulse.locale", lang), locale);
    await page.goto(appUrl + "/platform", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("lang", locale === "en" ? "en" : "zh-CN");
    await page.evaluate(lang => { document.documentElement.dataset.theme = lang === "en" ? "light" : "dark"; }, locale);
    for (const [index, section] of sections.entries()) {
      await page.setViewportSize({ width: 1440, height: 960 });
      await nav.getByRole("button").nth(index).click();
      await expect(nav.locator('[aria-current="page"]')).toHaveText(await nav.getByRole("button").nth(index).innerText());
      await expect(page.locator(".system-config-card").first()).toBeVisible();
      if (section === "users") await expect(page.locator(".system-config-card tbody tr").first()).toBeVisible();
      for (const width of [1440, 1024, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 960 });
        const issues = await page.evaluate(async () => {
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
          const errors = [];
          if (document.documentElement.scrollWidth > innerWidth + 1) errors.push("document");
          const userTable = document.querySelector(".platform-users .data-table-wrap");
          if (userTable && userTable.scrollWidth > userTable.clientWidth + 1) errors.push("user table");
          for (const field of document.querySelectorAll(".platform-users .system-user-actions button, .system-form .auth-input, .system-config-actions > *, .system-form .system-switch")) {
            const rect = field.getBoundingClientRect();
            if (rect.width && (rect.right > innerWidth + 1 || rect.height < 43 || rect.left < 0)) errors.push(field.className);
          }
          return errors;
        });
        assert.deepEqual(issues, [], locale + " " + section + " at " + width + "px " + issues);
        if (process.env.CAMPUSPULSE_PREVIEWS && (width === 1440 || width === 390)) {
          await page.screenshot({ path: process.env.CAMPUSPULSE_PREVIEWS + "/platform-" + locale + "-" + width + "-" + section + ".png" });
        }
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  console.log("Passed 100 platform section layouts and equal-sized site fields.");
}

async function checkAppearanceAndDrag(browser) {
  const prefs = { theme: "dark", locale: "zh", motion: true, notifications: false };
  checked(await call(userId, "/api/preferences", prefs, "PUT"), 200);
  const charts = ["one", "two"].map((id, index) => ({
    id, title: index ? "每月签到走势" : "每月签到人数", type: index ? "line" : "bar",
    datasetId, category: "month", metric: "attendance", aggregation: "sum",
  }));
  checked(await call(userId, "/api/canvas", { components: ["one", "two"], chartType: "one", datasetId, dashboard: true, charts }, "PUT"), 200);
  const page = await workspacePage(browser, userId, true);
  page.setDefaultTimeout(12000);
  try {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto(appUrl + "/settings", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.setItem("campuspulse-theme", "light"));
    await page.reload({ waitUntil: "networkidle" });
    const theme = page.getByRole("combobox", { name: "主题" });
    const verify = async light => {
      await expect(theme).toHaveText(light ? "浅色" : "深色");
      await expect(page.locator("html")).toHaveAttribute("data-theme", light ? "light" : "dark");
    };
    await verify(true);
    for (const light of [false, true]) {
      await theme.click();
      await page.getByRole("option", { name: light ? "浅色" : "深色" }).click();
      await verify(light);
      const html = await (await page.request.get(appUrl + "/reports")).text();
      assert.match(html, light ? /<html[^>]*data-theme="light"/ : /<html[^>]*data-theme="dark"/);
    }
    await page.getByRole("button", { name: "EN", exact: true }).click();
    const response = await page.goto(appUrl + "/datasets", { waitUntil: "networkidle" });
    const html = await response.text();
    assert.match(html, /<html[^>]*lang="en"/);
    assert.match(html, /<html[^>]*data-theme="light"/);
    assert.match(html, /aria-label="Workspace navigation"/);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("button", { name: "中", exact: true }).click();
    await page.goto(appUrl + "/settings", { waitUntil: "networkidle" });
    await verify(true);
    await page.getByRole("button", { name: "保存偏好" }).click();
    await expect(page.getByText("偏好已保存")).toBeVisible();
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: "networkidle" });
    await verify(true);
    let saves = 0, queries = 0;
    page.on("request", req => {
      if (req.url().endsWith("/api/canvas") && req.method() === "PUT") saves++;
      if (req.url().endsWith("/api/canvas/series")) queries++;
    });
    await page.goto(appUrl + "/canvas?dataset=" + datasetId, { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const cards = page.locator("[data-chart-id]");
    await expect(cards).toHaveCount(2);
    await expect(cards.first().locator("canvas").first()).toBeVisible();
    queries = 0;
    assert.equal(saves, 0, "Opening the canvas must not record a save");
    const grip = cards.first().locator('[aria-label="拖动排序"]');
    const positions = async () => {
      await cards.first().evaluate(el => el.scrollIntoView({ block: "start", behavior: "instant" }));
      const a = await grip.boundingBox(), b = await cards.last().boundingBox();
      return [{ x: Math.round(a.x + 15), y: Math.round(a.y + 20) }, { x: Math.round(b.x + 70), y: Math.round(b.y + 80) }];
    };
    const [a, b] = await positions();
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 12 });
    await expect(page.locator("[data-drop-label]")).toHaveAttribute("data-drop-label", "放到第 2 位");
    await expect(cards.first()).toHaveCSS("order", "1");
    await expect(cards.last()).toHaveCSS("order", "0");
    const verifyPosition = async () => {
      const box = await grip.boundingBox();
      assert.ok(Math.abs(box.x + 15 - b.x) < 3 && Math.abs(box.y + 20 - b.y) < 3, "Grip stays under the pointer");
      const slot = await cards.first().evaluate(el => {
        const parent = el.parentElement;
        return parent.getBoundingClientRect().left + parseFloat(getComputedStyle(parent, "::before").left);
      });
      assert.ok(Math.abs(slot - (b.x - 70)) < 2, "Drop marker occupies the actual destination");
    };
    await verifyPosition();
    if (process.env.CAMPUSPULSE_PREVIEWS) await page.screenshot({ path: process.env.CAMPUSPULSE_PREVIEWS + "/drag.png" });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.locator("[data-reordering]")).toHaveCount(0);
    await expect(cards.first()).toHaveAttribute("data-chart-id", "one");
    assert.equal(saves, 0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const touch = await page.context().newCDPSession(page);
    const send = (type, ...touchPoints) => touch.send("Input.dispatchTouchEvent", { type, touchPoints });
    await send("touchStart", a);
    await send("touchMove", b);
    await expect(page.locator("[data-dragging]")).toHaveCount(1);
    await verifyPosition();
    await send("touchEnd");
    await expect(cards.first()).toHaveAttribute("data-chart-id", "two");
    await expect.poll(() => saves).toBe(1);
    await expect(page.getByText("已保存到云端")).toBeVisible();
    await page.waitForLoadState("networkidle");
    assert.equal(queries, 0);
    await page.reload({ waitUntil: "networkidle" });
    await expect(cards.first()).toHaveAttribute("data-chart-id", "two");
    await expect(cards.first().locator("canvas").first()).toBeVisible();
    await page.waitForTimeout(650); // Exceed the 500 ms autosave debounce.
    assert.equal(saves, 1, "Reloading the canvas must not duplicate the audit record");
    console.log("Passed theme migration, switching, account defaults, pointer preview, Escape and touch reorder persistence.");
    await page.evaluate(() => localStorage.setItem("campuspulse.locale", "zh"));
    await page.goto(appUrl + "/dashboard", { waitUntil: "networkidle" });
    await expect(page.getByText("保存了画布", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("canvas.save")).toHaveCount(0);
    await page.goto(appUrl + "/admin", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "审计日志", exact: true }).click();
    const entry = page.locator("details").filter({ has: page.locator("summary", { hasText: "保存了画布" }) }).first();
    const summary = entry.locator("summary");
    await expect(summary).toContainText("审核测试成员");
    await expect(summary).toContainText("社团测试空间 · 图表画布");
    await expect(summary).toContainText("共 2 张图表");
    await expect(summary).not.toContainText("canvas.save");
    await expect(summary.locator("time")).toHaveText(/\d+:\d+:\d+/);
    await summary.click();
    await expect(entry.locator("code")).toHaveText("canvas.save");
    await expect(entry.locator("dl")).toContainText("图表数量");
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 940 });
      await entry.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(await entry.evaluate(el => el.scrollWidth <= el.clientWidth + 2 && document.documentElement.scrollWidth <= innerWidth + 1));
      if (process.env.CAMPUSPULSE_PREVIEWS) await page.screenshot({ path: process.env.CAMPUSPULSE_PREVIEWS + "/audit-" + width + ".png" });
    }
    await page.evaluate(id => {
      localStorage.setItem("campuspulse.locale", "en");
      localStorage.setItem("campuspulse-theme:" + id, "dark");
    }, userId);
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Audit trail", exact: true }).click();
    await expect(page.locator("summary", { hasText: "saved the canvas (2 charts)" }).first()).toBeVisible();
    console.log("Passed readable dashboard and expandable audit trail on desktop and mobile.");
  } finally { await closeWorkspacePage(page); }
}

async function checkWorkspaceLayout(browser, analysisId, reportId) {
  const page = await workspacePage(browser, userId, true);
  try {
    const pages = [
      ["/dashboard", ".workspace-task"], ["/datasets", ".dataset-card"], [`/datasets/${datasetId}`, "#data-preview table tbody tr"],
      [`/analysis?analysis=${analysisId}`, ".analysis-source-link"], [`/canvas?dataset=${datasetId}`, ".chart-recommendations"],
      [`/reports?report=${reportId}`, ".prose-report"], ["/settings", ".account-security"], ["/admin", ".admin-tabs"],
    ];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (message.type() === "error" && /hydration|duplicate|same key|NaN|TypeError/i.test(message.text())) errors.push(message.text());
    });
    await checkAccount(page, "/datasets/trash", "审核测试成员");
    for (const locale of ["en", "zh"]) for (const theme of ["dark", "light"]) for (const [path, content] of pages) {
      await page.setViewportSize({ width: 320, height: 900 });
      await page.evaluate(lang => localStorage.setItem("campuspulse.locale", lang), locale);
      await checkAccount(page, path, "审核测试成员");
      await expect(page.locator("html")).toHaveAttribute("lang", locale === "en" ? "en" : "zh-CN");
      await expect(page.locator(content).first()).toBeVisible();
      await expect(page.locator(".user-chip .user-name")).toHaveText("审核测试成员");
      await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme);
      for (const width of [320, 390, 768, 1440, 2549]) {
        await page.setViewportSize({ width, height: 900 });
        const layout = await page.evaluate(async () => {
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const overlap = [];
          const chip = document.querySelector(".user-chip");
          if (chip.offsetWidth) {
            const bounds = chip.getBoundingClientRect();
            const icon = chip.querySelector("svg").getBoundingClientRect();
            if (Math.abs(icon.right - bounds.right) > 1 || Math.abs(icon.top + icon.height / 2 - bounds.top - bounds.height / 2) > 1) overlap.push("settings alignment");
          }
          for (const group of document.querySelectorAll(".page-toolbar, .detail-actions, .data-preview-heading, .result-header, .report-downloads, .admin-tabs, .system-config-actions, .top-actions, .security-block-actions")) {
            const items = [...group.children].filter((child) => child.getClientRects().length).map((child) => child.getBoundingClientRect());
            if (items.some((a, index) => items.slice(index + 1).some((b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1))) overlap.push(group.className);
          }
          const overflowing = [...document.querySelectorAll(".content, .content *")].filter((child) => child.getBoundingClientRect().right > innerWidth + 1 && !child.closest(".data-table-wrap, .system-console-nav")).map((child) => `${child.getAttribute("class") || child.tagName} ${Math.round(child.getBoundingClientRect().right)}`).slice(0, 12);
          return { width: document.documentElement.scrollWidth, viewport: innerWidth, overlap, overflowing };
        });
        if (process.env.CAMPUSPULSE_PREVIEWS && [390,1440].includes(width)) {
          const name = (locale === "en" ? "-en" : "") + (theme === "light" ? "-light" : "") + path.split("?")[0].replaceAll("/", "-");
          await page.screenshot({path: process.env.CAMPUSPULSE_PREVIEWS + "/" + width + name + ".png"});
          if (width === 1440 && path === "/dashboard") {
            await page.locator(".sidebar-foot").screenshot({path: process.env.CAMPUSPULSE_PREVIEWS + "/account" + name + ".png"});
          }
        }
        const search = page.locator('[aria-keyshortcuts*="Control+k"]');
        if (await search.isVisible()) assert.ok((await search.boundingBox()).height <= 60, "Search too tall on " + path + " at " + width);
        if (path === "/dashboard") {
          if (width < 768) await search.click();
          else await page.keyboard.press("Control+k");
          const field = page.getByRole("searchbox");
          await expect(field).toBeFocused();
          await field.click();
          const frame = field.locator("..");
          await expect(field).toHaveCSS("outline-style", "none");
          await expect(frame).toHaveCSS("border-radius", "11px");
          await expect(frame).not.toHaveCSS("box-shadow", "none");
          assert.ok(await frame.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
          if (process.env.CAMPUSPULSE_PREVIEWS && [320,390,1440].includes(width)) {
            await page.locator("dialog[open]").screenshot({
              path: process.env.CAMPUSPULSE_PREVIEWS + "/" + width + "-" + locale + "-" + theme + "-search.png",
            });
          }
          await field.press("ArrowDown");
          await expect(page.locator("dialog[open] a").first()).toBeFocused();
          await expect(frame).toHaveCSS("box-shadow", "none");
          await page.keyboard.press("ArrowUp");
          await expect(field).toBeFocused();
          await page.keyboard.press("Escape");
          await expect(field).toBeHidden();
          await search.click();
          await field.fill("abc");
          const box = await page.locator("dialog[open]").boundingBox();
          await page.mouse.click(box.x + box.width / 2, box.y + 5);
          await expect(field).toHaveValue("abc");
          await field.hover();
          await page.mouse.down();
          await page.mouse.move(4, 4);
          await page.mouse.up();
          await expect(field).toBeVisible();
          if (width < 768) await page.touchscreen.tap(4, 4);
          else await page.mouse.click(4, 4);
          await expect(field).toBeHidden();
          await search.click();
          await expect(field).toHaveValue("");
          await page.locator("dialog[open] button").click();
          await expect(field).toBeHidden();
          const guide = page.locator('[aria-controls="workspace-steps"]');
          await expect(guide).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
          if (await guide.getAttribute("aria-expanded") === "false") await guide.click();
          await expect(page.locator("#workspace-steps a")).toHaveCount(3);
          if (process.env.CAMPUSPULSE_PREVIEWS && [320,390,1440].includes(width)) {
            await guide.evaluate(el => el.scrollIntoView({block: "center"}));
            await page.screenshot({path: process.env.CAMPUSPULSE_PREVIEWS + "/" + width + (locale === "en" ? "-en-" : "-") + theme + "-guide.png"});
          }
          await page.mouse.move(0,0);
        }
        assert.ok(layout.width <= width + 1, `${path} overflows at ${width}px (${layout.width}px, viewport ${layout.viewport}px, ${layout.overflowing.join(", ")})`);
        assert.deepEqual(layout.overlap, [], `${path} has overlapping controls at ${width}px`);
        if (width === 1440 && (content === ".analysis-source-link" || content === ".prose-report")) {
          const actions = page.locator(content === ".analysis-source-link" ? "article .report-downloads" : ".reports-layout section .report-downloads").first();
          const tops = await actions.locator(":scope > *").evaluateAll(items => items.map(el => el.getBoundingClientRect().top));
          assert.ok(tops.length >= 2 && Math.max(...tops) - Math.min(...tops) < 2, "Desktop actions must fit one row");
          if (theme === "dark" && locale === "zh" && process.env.CAMPUSPULSE_PREVIEWS) {
            await actions.evaluate(el => el.scrollIntoView({block:"center"}));
            await page.screenshot({path: process.env.CAMPUSPULSE_PREVIEWS + path.split("?")[0] + "-actions.png"});
          }
        }
        if (content === ".analysis-source-link") {
          const gap = await page.locator(content).evaluate((link) => link.getBoundingClientRect().top - link.previousElementSibling.getBoundingClientRect().bottom);
          assert.ok(gap >= 15, `Analysis title needs space above its source link at ${width}px`);
        }
        if (content.startsWith("#data-preview")) {
          const heading = page.locator(".data-preview-heading");
          await expect(heading.getByRole("button", { name: locale === "en" ? "Refresh data" : "刷新数据" })).toBeVisible();
          const gap = await heading.evaluate((element) => element.nextElementSibling.getBoundingClientRect().top - element.getBoundingClientRect().bottom);
          assert.ok(gap >= 15, `Refresh needs space above the data table at ${width}px`);
        }
      }
      if (content.startsWith("#data-preview")) {
        const reload = page.waitForResponse((response) => response.url().endsWith(`/api/datasets/${datasetId}?page=1`) && response.ok());
        await page.getByRole("button", { name: locale === "en" ? "Refresh data" : "刷新数据" }).click();
        await reload;
      }
    }
    assert.deepEqual(errors, []);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(appUrl + "/dashboard");
    const row = page.locator(".workspace-task").filter({ hasText: offlinePrompt });
    await expect(row).toContainText("测试负责人");
    await expect(row).toContainText("2026-12-20");
    await expect(row).toContainText("Checked the source table.");
    await row.getByRole("button", { name: "分派与截止日期" }).click();
    await row.locator('input[type="date"]').fill("2026-12-21");
    await row.getByRole("button", { name: "保存分派" }).click();
    await expect(row).toContainText("2026-12-21");
    await page.goto(appUrl + "/datasets");
    await page.locator('input[type="file"]').setInputFiles({ name: "多工作表样例.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: workbookBytes });
    const sheetDialog = page.getByRole("dialog", { name: "选择要导入的工作表" });
    await sheetDialog.getByRole("combobox", { name: "Excel 工作表" }).click();
    await sheetDialog.getByRole("option", { name: "签到", exact: true }).click();
    await sheetDialog.getByRole("button", { name: "导入所选工作表" }).click();
    await page.getByRole("button", { name: "确认导入" }).click();
    await page.getByRole("link", { name: /多工作表样例/ }).click();
    await expect(page.getByText("Excel 工作表 · 签到")).toBeVisible();
    await expect(page.getByRole("cell", { name: "43", exact: true })).toBeVisible();
    console.log("Passed eight populated workspace layouts in Chinese and English, light and dark themes at 320, 390, 768, 1440 and 2549 px, including task assignment, the analysis source gap and data refresh.");
  } finally { await closeWorkspacePage(page); }
}

async function token(id) {
  return await encode({ secret, token: { sub: id, authVersion: 0, name: id, email: id + "@example.test" }, maxAge: 600 });
}
async function call(id, path, data, method = data ? "POST" : "GET", spaceId) {
  return await fetch(appUrl + path, {
    method, headers: { "Content-Type": "application/json", Cookie: "next-auth.session-token=" + await token(id) + (spaceId ? `; campuspulse-space=${spaceId}` : "") },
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
      ('fixture-user','审核测试成员','fixture-user@example.test','USER',NOW()),
      ('fixture-assignee','测试负责人','fixture-assignee@example.test','USER',NOW());
    INSERT INTO "Space" ("id","name","slug","type","updatedAt") VALUES
      ('fixture-space','社团测试空间','personal-fixture-user','PERSONAL',NOW());
    INSERT INTO "Membership" ("id","userId","spaceId","role") VALUES ('fixture-membership','fixture-user','fixture-space','OWNER'), ('fixture-assignment','fixture-assignee','fixture-space','EDITOR');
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
    REPORT_CRON_SECRET: secret + "-scheduler", NEXTAUTH_SECRET: secret, NEXTAUTH_URL: appUrl, HOSTNAME: "127.0.0.1", PORT: String(appPort),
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
  const settings = { enabled: true, provider: "ai", endpoint: "", aiText: true, savedText: true, imageText: false, imageFile: false, timeout: 8 };
  const adminSpaces = await checked(await call(adminId, "/api/spaces"), 200).json();
  const adminPersonal = adminSpaces.spaces[0];
  assert.equal(adminSpaces.active, adminPersonal.id);
  assert.equal(adminPersonal.isOwner, true);
  assert.deepEqual(adminSpaces.spaces.filter((space) => !space.isOwner).map(({ id, role }) => ({ id, role })), [{ id: "fixture-space", role: "PLATFORM_ADMIN" }]);
  const memberSpaces = await checked(await call(userId, "/api/spaces"), 200).json();
  assert.deepEqual(memberSpaces.spaces.map((space) => space.id), ["fixture-space"]);
  await checked(await call(userId, "/api/spaces", { id: adminPersonal.id }, "PATCH"), 403);
  await checked(await call(userId, "/api/datasets", undefined, "GET", adminPersonal.id), 403);
  const staleSelection = await checked(await call(userId, "/api/spaces", undefined, "GET", adminPersonal.id), 200);
  assert.match(staleSelection.headers.get("set-cookie"), /campuspulse-space=;/);
  assert.equal((await staleSelection.json()).active, "fixture-space");
  const deletedSelection = await checked(await call(adminId, "/api/spaces", undefined, "GET", "deleted-space"), 200);
  assert.match(deletedSelection.headers.get("set-cookie"), /campuspulse-space=;/);
  assert.equal((await deletedSelection.json()).active, adminPersonal.id);
  await checked(await call(adminId, "/api/spaces", { id: "fixture-space" }, "PATCH"), 200);
  await checked(await call("fixture-assignee", "/api/spaces", { id: "fixture-space" }, "PATCH"), 200);
  await checked(await call(adminId, "/api/platform/config", { section: "moderation", value: settings }, "PUT"), 200);
  await checked(await call(adminId, "/api/platform/config", { action: "moderation_test" }), 200);
  const title = "FIXTURE_FOR_MANUAL_REVIEW";
  await checked(await call(userId, "/api/platform/usage"), 403);
  await checked(await call(userId, "/api/platform/moderation?page=2"), 403);
  await checked(await call(adminId, "/api/platform/moderation?page=0"), 400);
  const held = await checked(await call(userId, "/api/tasks", { title }), 409).json();
  const id = held.error.match(/CP-[0-9A-F]{18}/)?.[0];
  assert.ok(id);
  await checked(await call(userId, "/api/platform/moderation?id=" + id), 403);
  assert.equal((await checked(await call(userId, "/api/moderation/status?id=" + id), 200).json()).status, "PENDING");
  assert.equal((await checked(await call(adminId, "/api/platform/moderation?id=" + id), 200).json()).entry.content.text, title);
  await checked(await call(adminId, "/api/platform/moderation", { id, status: "APPROVED", decisionNote: "Checked." }, "PATCH"), 200);
  assert.equal((await checked(await call(userId, "/api/moderation/status?id=" + id), 200).json()).decisionNote,"Checked.");
  const usage = await checked(await call(adminId,"/api/platform/usage"),200).json();
  assert.ok(usage.rows.some(row => row.calls > 0 && row.responses > 0));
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
  const outage = await checked(await call(userId, "/api/tasks", { title: offlinePrompt }), 409).json();
  assert.match(outage.error, /Online moderation unavailable/);
  const outageId = outage.error.match(/CP-[0-9A-F]{18}/)?.[0];
  assert.ok(outageId);
  assert.equal((await checked(await call(userId, "/api/tasks", { title: offlinePrompt }), 409).json()).error, outage.error);
  assert.equal(classifierRequests, 3);
  const queue = await checked(await call(adminId, "/api/platform/moderation?status=PENDING"), 200).json();
  assert.ok(queue.entries.some((entry) => entry.id === outageId && entry.source === "ai_unavailable"));
  assert.equal((await db.query('SELECT COUNT(*)::int AS count FROM "ActionTask"')).rows[0].count, 1);
  await checked(await call(adminId, "/api/platform/moderation", { id: outageId, status: "APPROVED" }, "PATCH"), 200);
  const task = (await checked(await call(userId, "/api/tasks", { title: offlinePrompt }), 201).json()).task;
  await checked(await call(userId, "/api/tasks", { id: task.id, assigneeId: adminId }, "PATCH"), 400);
  await checked(await call(userId, "/api/tasks", { id: task.id, assigneeId: "fixture-assignee", dueOn: "2026-12-20" }, "PATCH"), 200);
  await checked(await call("fixture-assignee", "/api/tasks", { id: task.id, status: "DONE" }, "PATCH"), 404);
  await checked(await call("fixture-assignee", "/api/tasks", { id: task.id, status: "DONE", completionNote: "Checked the source table." }, "PATCH", "fixture-space"), 200);
  const taskList = await checked(await call(userId, "/api/tasks"), 200).json();
  const completed = taskList.tasks.find((item) => item.id === task.id);
  assert.equal(completed.assigneeId, "fixture-assignee");
  assert.equal(completed.dueOn, "2026-12-20");
  assert.equal(completed.completionNote, "Checked the source table.");
  assert.ok(completed.completedAt);
  const chartFields = await checked(await call(userId, `/api/datasets/${datasetId}?view=chart-fields`), 200).json();
  assert.deepEqual(chartFields.numericColumns, ["attendance"]);
  assert.ok(!JSON.stringify(chartFields).includes('"rows"'));
  const seriesUrl = `/api/canvas/series?dataset=${datasetId}&type=line&category=month&metric=attendance&aggregation=sum&month=1`;
  const series = await checked(await call(userId, seriesUrl), 200).json();
  assert.equal(series.datasetId, datasetId);
  assert.deepEqual(series.labels, ["2026-10"]);
  assert.deepEqual(series.values, [1711]);
  assert.equal(series.groups, 1);
  assert.equal(series.rowCount, 58);
  await checked(await call(adminId, seriesUrl), 404);
  const sheetForm = () => {
    const form = new FormData();
    form.set("file", new File([workbookBytes], "选表样例.xlsx"));
    return form;
  };
  const inspect = sheetForm();
  inspect.set("inspect", "sheets");
  const upload = async (body) => fetch(appUrl + "/api/import", { method: "POST", headers: { Cookie: "next-auth.session-token=" + await token(userId) }, body });
  assert.deepEqual((await checked(await upload(inspect), 200).json()).sheets, ["报名", "签到"]);
  const invalid = sheetForm();
  invalid.set("sheet", "不存在");
  await checked(await upload(invalid), 400);

  if (process.env.CAMPUSPULSE_SMOKE_BROWSER === "1") {
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL });
    const adminPage = await workspacePage(browser, adminId);
    try {
      await checkAccount(adminPage, "/settings", "审核测试管理员");
      await adminPage.setViewportSize({ width: 1024, height: 420 });
      const chip = adminPage.locator(".user-chip");
      await expect(adminPage.getByRole("combobox", { name: "当前空间" })).toBeEnabled();
      await expect(chip).toBeVisible();
      await chip.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const geometry = await chip.evaluate(el => {
        const icon = el.querySelector("svg");
        const label = el.querySelector(".user-name");
        const before = icon.getBoundingClientRect();
        const original = label.textContent;
        try {
          label.textContent = "长昵称".repeat(40);
          const after = icon.getBoundingClientRect();
          if (label.scrollWidth <= label.clientWidth || getComputedStyle(label).textOverflow !== "ellipsis") {
            throw new Error(JSON.stringify({width:label.clientWidth, text:label.scrollWidth, style:getComputedStyle(label).textOverflow, whiteSpace:getComputedStyle(label).whiteSpace, chip:el.clientWidth}));
          }
          return {
            aligned: before.width > 0 && before.x === after.x && before.y === after.y,
            truncated: label.scrollWidth > label.clientWidth && getComputedStyle(label).textOverflow === "ellipsis",
            separated: el.getBoundingClientRect().top > document.querySelector(".nav-list").getBoundingClientRect().bottom,
          };
        } finally {
          label.textContent = original;
        }
      });
      assert.deepEqual(geometry, { aligned: true, truncated: true, separated: true });
      await adminPage.setViewportSize({ width: 390, height: 844 });
      await adminPage.getByRole("combobox", { name: "当前空间" }).click();
      await expect(adminPage.getByRole("option", { name: /社团测试空间（非本人空间） · 系统管理员/ })).toBeVisible();
      await expect(adminPage.getByRole("option", { name: "个人空间 · 所有者" })).toBeVisible();
      await checkAccount(adminPage, "/admin", "审核测试管理员");
      await expect(adminPage.locator(".admin-tabs button")).toHaveCount(5);
      const platformLink = adminPage.getByRole("link", { name: "平台管理", exact: true });
      await expect(platformLink).toBeVisible();
      await platformLink.click();
      await expect(adminPage).toHaveURL(appUrl + "/platform");
      await expect(adminPage.locator(".system-section-heading")).toContainText("网站信息");
      await expect(adminPage.locator(".workspace-controls, .admin-tabs")).toHaveCount(0);
      const picker = adminPage.getByRole("combobox", { name: "全站配置分类" });
      for (const width of [320, 375, 390, 414, 768, 1024, 1440]) {
        await adminPage.setViewportSize({ width, height: 900 });
        await expect(picker).toBeVisible({ visible: width <= 760 });
        await expect(adminPage.locator(".system-console-nav")).toBeVisible({ visible: width > 760 });
        assert.ok(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Platform overflow at " + width);
        if (process.env.CAMPUSPULSE_PREVIEWS && [320,390,768,1440].includes(width)) {
          await adminPage.screenshot({ path: process.env.CAMPUSPULSE_PREVIEWS + "/platform-" + width + ".png" });
        }
      }
      const boxes = await adminPage.locator(".system-form .system-field > :last-child").evaluateAll(items =>
        items.map(item => { const { x, y, width, height } = item.getBoundingClientRect(); return { x, y, width, height }; }));
      assert.equal(boxes.length, 5);
      for (const row of [boxes.slice(0, 3), boxes.slice(3)]) {
        assert.ok(row.every(box => Math.abs(box.width - row[0].width) < 1 && box.height === row[0].height && box.y === row[0].y));
      }
      await checkPlatformForms(adminPage);
      await adminPage.getByRole("button", { name: "全站审计", exact: true }).click();
      await expect(adminPage).toHaveURL(appUrl + "/platform?section=audit");
      await adminPage.reload();
      await expect(adminPage.locator(".system-console-nav [aria-current]")).toHaveText("全站审计");
      const audit = adminPage.locator("details").filter({ has: adminPage.locator("summary", { hasText: "测试了审核服务" }) }).first();
      await expect(audit.locator("summary")).toContainText("审核测试管理员");
      await audit.locator("summary").click();
      await expect(audit.locator("code")).toHaveText("platform.moderation.test");
      await adminPage.setViewportSize({ width: 390, height: 844 });
      await picker.click();
      await adminPage.getByRole("option", { name: "内容审核", exact: true }).click();
      await expect(adminPage).toHaveURL(appUrl + "/platform?section=moderation");
      await adminPage.goBack();
      await expect(picker).toHaveText("全站审计");
      await adminPage.goForward();
      await expect(picker).toHaveText("内容审核");
      await adminPage.getByRole("combobox", { name: "筛选审核状态" }).click();
      await adminPage.getByRole("option", { name: "已通过" }).click();
      await adminPage.locator(".moderation-case").first().click();
      await expect(adminPage.locator(".moderation-detail")).toBeVisible();
      for (const width of [320, 390, 768, 1440, 2549]) {
        await adminPage.setViewportSize({ width, height: 900 });
        await adminPage.locator(".moderation-detail").evaluate(el => el.scrollIntoView());
        assert.ok(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Review overflow at " + width);
        if (process.env.CAMPUSPULSE_PREVIEWS && [390, 1440].includes(width)) {
          await adminPage.screenshot({ path: process.env.CAMPUSPULSE_PREVIEWS + "/" + width + "-review.png" });
        }
      }
      await adminPage.getByRole("link", { name: "返回管理员空间" }).click();
      await expect(adminPage.locator(".admin-tabs")).toBeVisible();
      await expect(platformLink).toBeVisible();
      const owner = await workspacePage(browser);
      try {
        await owner.goto(appUrl + "/admin", { waitUntil: "networkidle" });
        await expect(owner.locator('a[href="/platform"]')).toHaveCount(0);
        await owner.goto(appUrl + "/platform?section=users");
        await expect(owner.locator("main strong")).toHaveText("403");
        await expect(owner.locator(".platform-page")).toHaveCount(0);
      } finally {
        await closeWorkspacePage(owner);
      }
      console.log("Passed platform navigation, deep links, history, responsive layouts and owner access denial.");
    } catch (error) {
      await browser.close();
      throw error;
    } finally {
      if (!adminPage.isClosed()) await closeWorkspacePage(adminPage);
    }
    const page = await workspacePage(browser);
    try {
      await page.goto(appUrl + `/analysis?dataset=${datasetId}`);
      await page.getByRole("textbox", { name: "分析问题" }).fill(offlinePrompt);
      await page.getByRole("button", { name: "开始分析" }).click();
      const dialog = page.getByRole("dialog", { name: "已转人工复核" });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(/CP-[0-9A-F]{18}/);
      await expect(dialog.getByRole("button", { name: "关闭审核提示" })).toBeFocused();
      assert.ok((await dialog.boundingBox()).width < 390);
      await dialog.getByRole("button", { name: "查询审核状态" }).click();
      await expect(dialog.getByRole("status")).toHaveText("管理员尚未复核。");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await page.getByRole("button", { name: "查看审核详情" }).click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "知道了" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("textbox", { name: "分析问题" })).toHaveValue(offlinePrompt);
      console.log("Passed mobile browser outage dialog, case status check, Escape and reopening through the streamed analysis flow.");
    } finally {
      await closeWorkspacePage(page);
      await browser.close();
    }
  }

  const analysis = await checked(await call(userId, "/api/ai/analyze", { datasetId, prompt: "10 月签到总数是多少？", locale: "zh" }), 200).json();
  assert.equal(analysis.period.periods[0].total, 1711);
  const report = await checked(await call(userId, "/api/reports", { title: "签到复盘", datasetId, analysisId: analysis.id, locale: "zh" }), 201).json();
  assert.equal(report.report.content.analysisId, analysis.id);
  assert.match(report.markdown, /1711/);
  const direct = await checked(await call(userId, "/api/reports", { title: "直接生成签到报告", datasetId, prompt: "10 月签到总数是多少？", locale: "zh" }), 201).json();
  assert.match(direct.markdown, /\| 2026-10 \| attendance \| 1711 \|/);
  assert.match(direct.markdown, /version=1&row=1#data-preview/);
  assert.doesNotMatch(direct.markdown, /\/analysis\?analysis=/);
  const markdown = await checked(await call(userId, "/api/reports/export", { title: direct.report.title, markdown: direct.markdown, format: "markdown" }), 200);
  assert.equal(await markdown.text(), direct.markdown);
  const docx = await checked(await call(userId, "/api/reports/export", { title: direct.report.title, markdown: direct.markdown, format: "docx" }), 200);
  assert.match(docx.headers.get("Content-Type"), /wordprocessingml\.document/);
  const docxBytes = Buffer.from(await docx.arrayBuffer());
  assert.equal(docxBytes.subarray(0, 4).toString("hex"), "504b0304");
  if (process.env.CAMPUSPULSE_PREVIEWS) await writeFile(process.env.CAMPUSPULSE_PREVIEWS + "/report.docx", docxBytes);
  const reports = await checked(await call(userId, "/api/reports"), 200).json();
  assert.equal(reports.reports[0].content, undefined);
  const shareUrl = "/api/reports/" + direct.report.id + "/share";
  const { preview } = await checked(await call(userId, shareUrl), 200).json();
  checked(await call("fixture-assignee", shareUrl, undefined, "GET", "fixture-space"), 403);
  const share = await checked(await call(userId, shareUrl, { days: 1, confirmed: preview }), 200).json();
  const read = () => fetch(appUrl + "/shared-report/read", { method: "POST", headers: { Authorization: "Bearer " + share.path.split("#")[1] } });
  assert.equal(await checked(await read(), 200).text(), preview);
  if (process.env.CAMPUSPULSE_SMOKE_BROWSER === "1") {
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL });
    try {
      const editor = await workspacePage(browser, "fixture-assignee");
      await editor.context().addCookies([{name: "campuspulse-space", value: "fixture-space", url: appUrl}]);
      const response = await editor.goto(appUrl + "/dashboard");
      const nav = (await response.text()).match(/<nav class="nav-list".*?<\/nav>/s)?.[0] ?? "";
      assert.match(nav, /href="\/settings"/);
      assert.doesNotMatch(nav, /href="\/admin"/);
      await expect(editor.locator(".workspace-controls [role=combobox]")).toBeEnabled();
      await editor.waitForLoadState("networkidle");
      await expect(editor.locator(".nav-list a[href='/settings']")).toHaveCount(1);
      await editor.goto(appUrl + "/admin", { waitUntil: "networkidle" });
      await expect(editor.getByRole("heading", { name: "暂无访问权限" })).toBeVisible();
      await expect(editor.getByRole("link", { name: "返回工作空间" })).toHaveAttribute("href", "/dashboard");
      await expect(editor.locator(".admin-tabs")).toHaveCount(0);
      await editor.goto(appUrl + "/datasets/missing-dataset", { waitUntil: "networkidle" });
      await expect(editor.getByRole("heading", { name: "找不到这个页面" })).toBeVisible();
      console.log("Verified authenticated workspace 403 and missing dataset 404.");
      await closeWorkspacePage(editor);
      console.log("Verified editor navigation on first paint and after hydration.");
      const page = await workspacePage(browser);
      page.setDefaultTimeout(12000);
      await page.setViewportSize({ width: 1440, height: 960 });
      await page.goto(appUrl + "/reports?report=" + direct.report.id);
      await expect(page.locator(".markdown-preview table").first()).toContainText("1711");
      console.log("Verified internal report table.");
      const shareBox = page.locator("details").filter({ has: page.getByText("只读分享", { exact: true }) });
      await shareBox.locator("summary").click();
      await expect(shareBox.locator("table").first()).toContainText("1711");
      await expect(shareBox.locator("a, img")).toHaveCount(0);
      const expiry = shareBox.getByRole("combobox", { name: "有效期" });
      const confirm = shareBox.getByRole("button", { name: "确认预览并创建链接" });
      for (const width of [390, 1440]) {
        await page.setViewportSize({width, height: 960});
        await confirm.scrollIntoViewIfNeeded();
        const button = await confirm.boundingBox(), select = await expiry.boundingBox();
        assert.ok(button.height <= 50 && select.height <= 50);
        if (width === 1440) assert.ok(Math.abs(button.y - select.y) < 2);
        if (process.env.CAMPUSPULSE_PREVIEWS) await shareBox.screenshot({ path: process.env.CAMPUSPULSE_PREVIEWS + "/share-" + width + ".png" });
      }
      console.log("Verified share preview and control layout.");
      await page.emulateMedia({ media: "print" });
      await expect(page.locator(".markdown-preview table").first()).toHaveCSS("display", "table");
      await expect(shareBox).toBeHidden();
      await page.pdf({ format: "A4", path: process.env.CAMPUSPULSE_PREVIEWS ? process.env.CAMPUSPULSE_PREVIEWS + "/report.pdf" : undefined });
      if (process.env.CAMPUSPULSE_PREVIEWS) {
        await page.locator(".markdown-preview tbody").first().evaluate(body => {
          const row = body.rows[0];
          for (let n = 2; n <= 80; n++) {
            const copy = row.cloneNode(true);
            copy.cells[0].textContent = "R" + n;
            copy.cells[3].textContent = "Row " + n;
            body.append(copy);
          }
        });
        await page.pdf({ format: "A4", path: process.env.CAMPUSPULSE_PREVIEWS + "/long.pdf" });
      }
      await page.waitForLoadState("networkidle");
      await closeWorkspacePage(page);
      const reader = await browser.newPage({ viewport: {width: 390, height: 844} });
      await reader.goto(appUrl + share.path);
      await expect(reader.locator("table").first()).toContainText("1711");
      await expect(reader.locator("main a, main img")).toHaveCount(0);
      assert.ok(await reader.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally { await browser.close(); }
  }
  checked(await call(userId, shareUrl, undefined, "DELETE"), 200);
  checked(await read(), 404);

  const schedulePath = "/api/reports/schedules";
  const config = { title: "月度报告", date: "month", metric: "attendance", locale: "zh", cadence: "monthly" };
  const job = await checked(await call(userId, schedulePath, { datasetId, config }), 201).json();
  await db.query(`UPDATE "ReportSchedule" SET "nextRun" = '2020-11-01T00:00:00Z' WHERE id=$1`, [job.id]);
  checked(await call(userId, "/api/datasets/" + datasetId, undefined, "DELETE"), 409);
  const runner = appUrl + "/internal/report-runs";
  checked(await fetch(runner, { method: "POST" }), 401);
  const runJob = () => fetch(runner, { method: "POST", headers: { Authorization: "Bearer " + secret + "-scheduler" } });
  assert.equal((await checked(await runJob(), 200).json()).created, 1);
  checked(await call(userId, schedulePath, { id: job.id }, "DELETE"), 200);
  assert.equal((await checked(await runJob(), 200).json()).due, 0);
  console.log("Passed share permissions, access, revocation, scheduling, execution and cancellation.");
  if (process.env.CAMPUSPULSE_SMOKE_BROWSER === "1") {
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL });
    try { await checkWorkspaceLayout(browser, analysis.id, report.report.id); await checkAppearanceAndDrag(browser); }
    finally { await browser.close(); }
  }

  const tableUrl = "/api/datasets/" + datasetId;
  const edit = { action: "edit", version: 1, removed: [0] };
  checked(await call(userId, tableUrl, edit, "PUT"), 200);
  const history = await checked(await call(userId, tableUrl + "?page=1&version=1"), 200).json();
  const latest = await checked(await call(userId, tableUrl + "?page=1"), 200).json();
  assert.equal(history.dataset.evidence[0].content.rows[0].attendance, 1);
  assert.equal(latest.dataset.evidence[0].content.rows[0].attendance, 2);
  assert.equal(latest.version, 2);
  checked(await call(userId, tableUrl, edit, "PUT"), 409);

  const image = await readFile("data/test-materials/07-ocr-workshop.png");
  async function uploadImage() {
    const form = new FormData();
    form.set("file", new File([image], "审核样张.png", { type: "image/png" }));
    return fetch(appUrl + "/api/import", { method: "POST", headers: { Cookie: "next-auth.session-token=" + await token(userId) }, body: form });
  }
  async function checkImageCase(held, stage) {
    const id = (await checked(held, 409).json()).error.match(/CP-[0-9A-F]{18}/)?.[0];
    assert.ok(id);
    const route = "/api/platform/moderation?id=" + id;
    const { entry } = await checked(await call(adminId, route), 200).json();
    assert.equal(entry.stage, stage);
    assert.equal(entry.submitterName, "审核测试成员");
    assert.deepEqual(entry.attachment, { name: "审核样张.png", available: true });
    assert.deepEqual(entry.content.type, stage === "image_upload" ? "image" : "text");
    assert.ok(!entry.content.imageBase64);
    await checked(await call(userId, route + "&file=download"), 403);
    await checked(await fetch(appUrl + route + "&file=preview"), 401);
    const preview = checked(await call(adminId, route + "&file=preview"), 200);
    assert.equal(preview.headers.get("content-type"), "image/png");
    assert.match(preview.headers.get("content-disposition"), /^inline;/);
    assert.deepEqual(Buffer.from(await preview.arrayBuffer()), image);
    const download = checked(await call(adminId, route + "&file=download"), 200);
    assert.match(download.headers.get("content-disposition"), /^attachment; filename\*=/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), image);
    if (entry.content.type === "text") assert.equal(await checked(await call(adminId, route + "&file=text"), 200).text(), entry.content.text);
    await checked(await call(adminId, "/api/platform/moderation", { id, status: "APPROVED" }, "PATCH"), 200);
  }
  await checked(await call(adminId, "/api/platform/config", { section: "moderation", value: { ...settings, imageFile: true, imageText: true } }, "PUT"), 200);
  holdImageUpload = true;
  await checkImageCase(await uploadImage(), "image_upload");
  holdImageText = true;
  await checkImageCase(await uploadImage(), "image_extraction");
  const imported = await checked(await uploadImage(), 201).json();
  assert.equal(imported.dataset.status, "PROCESSING");
  const photoUrl = "/api/datasets/" + imported.dataset.id;
  const correction = { edits: [{ row: 0, field: "attendance", value: "27" }], removed: [1], added: [{ attendance: "13" }] };
  holdCorrection = true;
  await checkImageCase(await call(userId, photoUrl, correction, "PATCH"), "image_correction");
  await checked(await call(userId, photoUrl, correction, "PATCH"), 200);
  const corrected = await checked(await call(userId, photoUrl + "?page=1"), 200).json();
  assert.equal(corrected.dataset.status, "READY");
  assert.deepEqual(corrected.dataset.evidence[0].content.rows, [{ attendance: "27" }, { attendance: "13" }]);
  const original = await checked(await call(userId, photoUrl + "/download?preview=1"), 200).arrayBuffer();
  assert.deepEqual(Buffer.from(original), image);
  console.log(`Passed ${migrations.length} migrations, scoped AI moderation, outage fallback, manual approval and replay, PostgreSQL paging, verified report reuse, and upload/OCR/correction/download with local provider fixtures.`);
} catch (error) {
  console.error(output);
  throw error;
} finally {
  if (app) app.kill();
  provider.close();
  await socket.stop().catch(() => undefined);
  await db.close();
}
