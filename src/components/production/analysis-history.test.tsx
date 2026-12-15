// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ProductionAnalysis from "./analysis";

vi.mock("@/lib/locale", () => ({ useAppLocale: () => ["zh", vi.fn()] }));
vi.mock("@/components/workspace-shell", () => ({ WorkspaceShell: ({ children }: { children: unknown }) => children }));

const saved = () => [
  { id: "a1", prompt: "10月签到总数是多少？", dataset: { id: "d1", name: "club-operations.csv" }, createdAt: "2026-11-10T10:00:00Z" },
  { id: "a2", prompt: "为什么 11 月签到下降？", dataset: { id: "d1", name: "club-operations.csv" }, createdAt: "2026-11-09T10:00:00Z" },
];
const dataset = { id: "d1", name: "club-operations.csv", status: "READY", rowCount: 2, columnCount: 2 };

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("asks for confirmation, then deletes the chosen saved analysis and keeps the rest", async () => {
  let items = saved();
  const deleted: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/datasets") return Response.json({ datasets: [dataset] });
    if (url === "/api/ai/analyze") return Response.json({ analyses: items, canEdit: true });
    if (url.startsWith("/api/ai/analyze?id=") && init?.method === "DELETE") {
      const id = decodeURIComponent(url.split("id=")[1]);
      deleted.push(id);
      items = items.filter((item) => item.id !== id);
      return Response.json({ ok: true });
    }
    return Response.json({ references: [], canEdit: true });
  });
  render(createElement(ProductionAnalysis));
  await screen.findByText("为什么 11 月签到下降？");
  expect(document.querySelectorAll(".analysis-history-row")).toHaveLength(2);

  await userEvent.click(screen.getByRole("button", { name: "删除分析 10月签到总数是多少？" }));
  expect(deleted).toEqual([]);
  const dialog = document.querySelector<HTMLDialogElement>("dialog.action-dialog")!;
  expect(within(dialog).getByText("删除已保存的分析")).toBeTruthy();
  await userEvent.click(within(dialog).getByRole("button", { name: "确认删除" }));

  await waitFor(() => expect(deleted).toEqual(["a1"]));
  await waitFor(() => expect(screen.queryByText("10月签到总数是多少？")).toBeNull());
  expect(screen.getByText("为什么 11 月签到下降？")).toBeTruthy();
});

it("cancelling the confirmation keeps the saved analysis", async () => {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    requests.push((init?.method ?? "GET") + " " + url);
    if (url === "/api/datasets") return Response.json({ datasets: [dataset] });
    if (url === "/api/ai/analyze") return Response.json({ analyses: saved(), canEdit: true });
    return Response.json({ references: [], canEdit: true });
  });
  render(createElement(ProductionAnalysis));
  await screen.findByText("10月签到总数是多少？");
  await userEvent.click(screen.getByRole("button", { name: "删除分析 10月签到总数是多少？" }));
  const dialog = document.querySelector<HTMLDialogElement>("dialog.action-dialog")!;
  await userEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  expect(requests.some((entry) => entry.startsWith("DELETE"))).toBe(false);
  expect(screen.getByText("10月签到总数是多少？")).toBeTruthy();
});

it("hides delete controls when the workspace is read-only", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/datasets") return Response.json({ datasets: [dataset] });
    if (url === "/api/ai/analyze") return Response.json({ analyses: saved(), canEdit: false });
    return Response.json({ references: [], canEdit: false });
  });
  render(createElement(ProductionAnalysis));
  await screen.findByText("10月签到总数是多少？");
  expect(screen.queryByRole("button", { name: /删除分析/ })).toBeNull();
});
