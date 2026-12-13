import { expect, test } from "@playwright/test";
import { encode } from "next-auth/jwt";

test("mobile evidence links open the correct page and row", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const session = await encode({ token: { sub: "demo-user", authVersion: 0, name: "Demo", email: "demo@campuspulse.local" }, secret: "playwright-test-secret", maxAge: 3600 });
  await page.context().addCookies([{ name: "next-auth.session-token", value: session, url: baseURL! }]);
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: { user: { id: "demo-user" } } }));
  await page.route(/\/api\/datasets\/statistics-fixture\?page=\d+$/, (route) => {
    const pageNumber = Number(new URL(route.request().url()).searchParams.get("page"));
    const start = (pageNumber - 1) * 50;
    return route.fulfill({ json: { page: { number: pageNumber, size: 50, total: 58 }, dataset: {
      id: "statistics-fixture", name: "签到记录", sourceType: "CSV", status: "READY", rowCount: 58, columnCount: 2, healthScore: 100,
      evidence: [{ kind: "TABLE", content: { columns: ["month", "attendance"], rows: Array.from({ length: Math.min(50, 58 - start) }, (_, index) => ({ month: "2026-10", attendance: start + index + 1 })) } }],
    } } });
  });

  await page.goto("/datasets/statistics-fixture?row=58#data-preview");
  const highlighted = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "58", exact: true }) });
  await expect(highlighted).toHaveAttribute("aria-current", "true");
  await expect(highlighted).toBeFocused();
  await expect(highlighted.getByRole("cell", { name: "2026-10" })).toBeVisible();
  await page.getByRole("button", { name: "上一页" }).click();
  await expect(page.getByRole("rowheader", { name: "1", exact: true })).toBeVisible();
  await expect(highlighted).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
});

test("reviewing an image unlocks analysis using the corrected cells", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const session = await encode({ token: { sub: "demo-user", authVersion: 0, name: "Demo", email: "demo@campuspulse.local" }, secret: "playwright-test-secret", maxAge: 3600 });
  await page.context().addCookies([{ name: "next-auth.session-token", value: session, url: baseURL! }]);
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: { user: { id: "demo-user" } } }));
  let reviewed = false;
  await page.route(/\/api\/datasets\/review-fixture(?:\?page=1)?$/, async (route) => {
    if (route.request().method() === "PATCH") {
      expect(route.request().postDataJSON()).toEqual({ edits: [{ row: 0, field: "签到人数", value: "27" }], removed: [1], added: [{ 签到人数: "13" }] });
      reviewed = true;
      await route.fulfill({ json: { ok: true } });
      return;
    }
    await route.fulfill({ json: { canEdit: true, version: 1, latest: 1, versions: [], dataset: {
      id: "review-fixture", name: "签到截图", sourceType: "IMAGE", status: reviewed ? "READY" : "PROCESSING", rowCount: 2, columnCount: 1, healthScore: 100,
      evidence: [{ kind: "OCR", content: { columns: ["签到人数"], rows: reviewed ? [{ 签到人数: 27 }, { 签到人数: 13 }] : [{ 签到人数: 21 }, { 签到人数: 3 }], ocr: { text: "签到人数 27", model: "fixture" } } }],
    } } });
  });
  await page.goto("/datasets/review-fixture");
  await expect(page.getByRole("heading", { name: "校对识别结果" })).toBeVisible();
  await expect(page.getByRole("link", { name: "分析此数据集" })).toHaveCount(0);
  await page.getByRole("textbox", { name: "第 1 行 签到人数" }).fill("27");
  await page.getByRole("button", { name: "移除行" }).nth(1).click();
  const confirmation = page.getByRole("dialog", { name: "移除记录" });
  await expect(confirmation.getByRole("button", { name: "取消" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirmation).toHaveCount(0);
  await expect(page.getByRole("button", { name: "恢复行" })).toHaveCount(0);
  await page.getByRole("button", { name: "移除行" }).nth(1).click();
  await confirmation.getByRole("button", { name: "确认移除" }).click();
  await page.getByRole("button", { name: "补录一行" }).click();
  await page.getByRole("textbox", { name: "新增第 1 行 签到人数" }).fill("13");
  await page.getByRole("button", { name: "确认数据" }).click();
  await expect(page.getByRole("link", { name: "分析此数据集" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "27", exact: true })).toBeVisible();
});
