import { defineConfig, devices } from "@playwright/test";
const port = process.env.PLAYWRIGHT_PORT ?? "3390";
const baseURL = `http://127.0.0.1:${port}`;

const testServer = process.env.PLAYWRIGHT_DEV_SERVER === "1"
  ? "npm run dev -- --webpack --hostname 127.0.0.1 --port " + port
  : "npm run build && node -e \"const fs=require('node:fs');for(const item of ['public','.next/static']){if(fs.existsSync(item))fs.cpSync(item,'.next/standalone/'+item,{recursive:true})}\" && node .next/standalone/server.js";

export default defineConfig({
  testDir: "./tests",
  testIgnore: "production.spec.ts",
  timeout: 30_000,
  use: { baseURL, trace: "on-first-retry" },
  webServer: { env: { CARBON_AI_API_KEY: "", CARBON_AI_BASE_URL: "https://api.deepseek.com", CARBON_AI_MODEL: "deepseek-flash", NEXTAUTH_URL: baseURL, NEXTAUTH_SECRET: "playwright-test-secret", DEMO_AUTH_ENABLED: "true", DEMO_EMAIL: "demo@campuspulse.local", DEMO_PASSWORD: "playwright-only-secret", HOSTNAME: "127.0.0.1", PORT: port }, command: testServer, url: `${baseURL}/api/health`, reuseExistingServer: false, timeout: 120_000 },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], ...(process.env.PLAYWRIGHT_BROWSER_CHANNEL ? { channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL } : {}) } }],
});








