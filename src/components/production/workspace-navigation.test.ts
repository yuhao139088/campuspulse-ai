/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LocaleProvider } from "@/lib/locale";
import ProductionDashboard from "./dashboard";

vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));

const board = {
  tasks: [{ id: "a", title: "Plan", status: "OPEN", assigneeId: "editor" }],
  total: 10000, pageSize: 10, page: 1, members: [{ id: "editor", name: "Sam" }], canEdit: true,
};
const data = {
  user: { id: "me", name: "Sky" }, space: { id: "team", name: "Club" },
  datasets: [], analyses: [], reports: [], logs: [], health: null,
  counts: { datasets: 0, analyses: 0, reports: 0 }, ...board,
};

function setup(editable = true) {
  const spy = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === "/api/auth/session") return Response.json({ user: data.user });
    if (url === "/api/spaces") return Response.json({
      active: "team", user: { globalRole: "USER" },
      spaces: [{ ...data.space, isOwner: false, role: editable ? "EDITOR" : "VIEWER" }],
    });
    if (url.startsWith("/api/dashboard?section=tasks")) return Response.json({
      ...board, tasks: [{ id: "b", title: "Updated", status: "DONE" }], page: 2,
    });
    if (url.startsWith("/api/dashboard")) return Response.json({ ...data, canEdit: editable });
    if (url === "/api/tasks" && options?.method === "PATCH") return Response.json({ ok: true });
    if (url.startsWith("/api/search?")) return Response.json({ results: [{ kind: "task", label: "Plan", id: "a&b" }] });
    return Response.json({});
  });
  vi.stubGlobal("fetch", spy);
  render(createElement(LocaleProvider, { initial: "zh" }, createElement(ProductionDashboard)));
  return spy;
}

beforeEach(() => {
  localStorage.setItem("campuspulse.locale", "zh");
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event("close")); };
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); localStorage.clear(); history.replaceState(null, "", "/dashboard");
});

it("uses initial tasks once and only fetches the requested page and filter", async () => {
  const spy = setup();
  expect(await screen.findByText("Plan")).toBeTruthy();
  expect(screen.getByText(/负责人 · Sam/)).toBeTruthy();
  expect(spy.mock.calls.filter(([url]) => url === "/api/dashboard")).toHaveLength(1);
  expect(spy.mock.calls.some(([url]) => url === "/api/tasks" || url.includes("section=tasks"))).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "全部" }));
  expect(screen.getByText("Plan")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  expect(await screen.findByText("Updated")).toBeTruthy();
  expect(screen.queryByText("Plan")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "已完成" }));
  await waitFor(() => expect(spy.mock.calls.map(([url]) => url).filter(url => url.includes("section=tasks"))).toEqual([
    "/api/dashboard?section=tasks&page=2", "/api/dashboard?section=tasks&page=1&status=DONE",
  ]));
});

it("scrolls to the board when a dashboard hash arrives before the data", async () => {
  history.replaceState(null, "", "/dashboard#tasks");
  const scroll = vi.fn();
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = scroll;
  try {
    setup();
    await screen.findByText("Plan");
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
  } finally { HTMLElement.prototype.scrollIntoView = original; }
});

it("preserves PATCH and refreshes only the focused task", async () => {
  history.replaceState(null, "", "/dashboard?task=a#tasks");
  const spy = setup();
  fireEvent.click(await screen.findByRole("button", { name: "标为完成" }));
  expect(await screen.findByText("Updated")).toBeTruthy();
  expect(spy.mock.calls.filter(([url]) => url.startsWith("/api/dashboard")).map(([url]) => url))
    .toEqual(["/api/dashboard?task=a", "/api/dashboard?section=tasks&page=1&task=a"]);
  expect(spy).toHaveBeenCalledWith("/api/tasks", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ id: "a", status: "DONE", completionNote: "" }) }));
});

it("keeps non-owner identity visible, remembers the guide and switches locale for viewers", async () => {
  setup(false);
  expect(await screen.findByText("非本人空间")).toBeTruthy();
  expect(screen.queryByRole("link", { name: "管理员空间" })).toBeNull();
  const guide = await screen.findByRole("button", { name: /新手引导/ });
  fireEvent.click(guide);
  expect(guide.getAttribute("aria-expanded")).toBe("false");
  expect(localStorage.getItem("campuspulse.guide.me.team")).toBe("closed");
  fireEvent.click(screen.getByRole("button", { name: "EN" }));
  expect(await screen.findByText("Not your workspace")).toBeTruthy();
  expect(screen.getByText("No activity recorded in this workspace yet.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Mark done" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Import data" })).toBeNull();
});

it("opens quick actions with Ctrl+K and searches with an encoded deep link", async () => {
  const spy = setup(false);
  await screen.findByText("Plan");
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const dialog = within(screen.getByRole("dialog", { name: "全局搜索" }));
  expect(dialog.getByRole("link", { name: "浏览数据" })).toBeTruthy();
  const input = dialog.getByRole("searchbox");
  fireEvent.change(input, { target: { value: "  A&B " } });
  const result = await dialog.findByRole("link", { name: /Plan/ });
  expect(result.getAttribute("href")).toBe("/dashboard?task=a%26b#tasks");
  expect(spy.mock.calls.filter(([url]) => url.startsWith("/api/search")).map(([url]) => url)).toEqual(["/api/search?q=A%26B"]);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(document.activeElement).toBe(result);
  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});
