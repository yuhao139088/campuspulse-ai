import { test, expect } from "@playwright/test";

test("missing route preserves 404, navigation and responsive layout", async ({ page }) => {
  const response = await page.goto("/missing-workspace-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "找不到这个页面" })).toBeVisible();
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.CAMPUSPULSE_PREVIEWS) await page.screenshot({ path: process.env.CAMPUSPULSE_PREVIEWS + "/404-" + width + ".png" });
  }
  await page.getByRole("link", { name: "返回首页" }).click();
  await expect(page).toHaveURL("/");
});

test("expired shared reports never reveal the link token or render an error as Markdown", async ({ page }) => {
  await page.goto("/shared-report#invalid-link");
  await expect(page.getByRole("heading", { name: "分享链接已失效" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("invalid-link");
  await page.evaluate(() => localStorage.setItem("campuspulse.locale", "en"));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Share link unavailable" })).toBeVisible();
});

test("shared report handles service failures, retry and common status codes", async ({ page }) => {
  let status = 503;
  await page.route("**/shared-report/read", route => status === 0 ? route.abort() :
    route.fulfill({ status, body: status === 200 ? "# 恢复成功" : "internal trace" }));
  await page.goto("/shared-report");
  await expect(page.getByRole("heading", { name: "服务暂时不可用" })).toBeVisible();
  status = 200;
  await page.getByRole("button", { name: "重新尝试" }).click();
  await expect(page.getByText("恢复成功")).toBeVisible();
  for (status of [0, 400, 401, 403, 405, 408, 409, 413, 422, 429, 500, 502, 504]) {
    await page.reload();
    await expect(page.locator("main strong")).toHaveText(status ? String(status) : "离线");
    await expect(page.locator("body")).not.toContainText("internal trace");
    if (status === 401) await expect(page.getByRole("link", { name: "重新登录" })).toHaveAttribute("href", "/login");
  }
});
