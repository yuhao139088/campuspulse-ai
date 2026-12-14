import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/errors";
import { auditCopy } from "@/lib/audit-copy";
import { GET as dashboard } from "./route";
import { GET as search } from "../search/route";

const { access, db } = vi.hoisted(() => {
  const table = () => ({ findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) });
  return {
    access: vi.fn(),
    db: {
      dataset: { ...table(), aggregate: vi.fn().mockResolvedValue({ _avg: { healthScore: 91.8 }, _count: 101 }) },
      user: table(), actionTask: table(), membership: table(), report: table(), analysis: table(), auditLog: table(),
    },
  };
});
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/access", async () => {
  const { ApiError } = await import("@/lib/errors");
  const { ZodError } = await import("zod");
  return { workspaceAccess: access, ApiError, apiFailure: (error: Error) =>
    Response.json({}, { status: error instanceof ApiError ? error.status : error instanceof ZodError ? 400 : 500 }) };
});

const session = { space: { id: "current", name: "Team" }, user: { id: "me", demo: false }, role: "ADMIN", membershipRole: null };
const request = (query: string) => new Request("https://local.test/api/" + query);
beforeEach(() => { vi.clearAllMocks(); access.mockResolvedValue(session); });

it("rejects unauthorized queries without reading anything", async () => {
  access.mockRejectedValue(new ApiError(403, "Denied"));
  expect((await search(request("search?q=team"))).status).toBe(403);
  expect((await dashboard(request("dashboard?section=tasks"))).status).toBe(403);
  for (const table of Object.values(db)) expect(table.findMany).not.toHaveBeenCalled();
});

it("searches only the authorized workspace, escapes LIKE and returns minimal labels", async () => {
  db.dataset.findMany.mockResolvedValueOnce([{ id: "one", name: "A", ownerId: "ignored" }]);
  db.analysis.findMany.mockResolvedValueOnce([{ id: "two", prompt: "B" }]);
  db.report.findMany.mockResolvedValueOnce([{ id: "three", title: "C" }]);
  db.actionTask.findMany.mockResolvedValueOnce([{ id: "four", title: "D" }]);
  const response = await search(request("search?spaceId=foreign&q=%20A%25_%5C%20"));
  const match = { contains: "A\\%\\_\\\\", mode: "insensitive" };
  expect(db.dataset.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 6, where: { spaceId: "current", name: match } }));
  expect(db.analysis.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 6, where: { dataset: { spaceId: "current" }, prompt: match } }));
  for (const table of [db.report, db.actionTask]) expect(table.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 6, where: { spaceId: "current", title: match } }));
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({ results: [
    { kind: "dataset", id: "one", label: "A" }, { kind: "analysis", id: "two", label: "B" },
    { kind: "report", id: "three", label: "C" }, { kind: "task", id: "four", label: "D" },
  ] });
});

it("does not access storage on empty or invalid input or demo searches", async () => {
  expect(await (await search(request("search?q=%20"))).json()).toEqual({ results: [] });
  expect((await search(request("search?q=" + "x".repeat(101)))).status).toBe(400);
  expect((await dashboard(request("dashboard?page=-1"))).status).toBe(400);
  expect((await dashboard(request("dashboard?status=UNKNOWN"))).status).toBe(400);
  access.mockResolvedValueOnce({ ...session, user: { demo: true } });
  expect((await (await search(request("search?q=签到"))).json()).results.length).toBeGreaterThan(0);
  for (const table of Object.values(db)) expect(table.findMany).not.toHaveBeenCalled();
});

it("exposes actual membership separately from admin capabilities and limits the first page", async () => {
  db.actionTask.count.mockResolvedValueOnce(10000);
  db.membership.findMany.mockResolvedValueOnce([{ user: { id: "e", name: "Editor" } }]);
  const result = await (await dashboard(request("dashboard"))).json();
  expect(result).toMatchObject({ role: null, canEdit: true, total: 10000, health: 92, counts: { datasets: 101 }, members: [{ id: "e", name: "Editor" }] });
  expect(db.actionTask.findMany).toHaveBeenCalledTimes(1);
  expect(db.actionTask.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { spaceId: "current" }, take: 10, skip: 0, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  }));
  expect(db.membership.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { spaceId: "current", role: { in: ["OWNER", "ADMIN", "EDITOR"] }, user: { disabled: false } },
  }));
});

it("scopes page counts, filters and focused task IDs without reloading metrics", async () => {
  access.mockResolvedValue({ ...session, role: "VIEWER", membershipRole: "VIEWER" });
  const result = await (await dashboard(request("dashboard?section=tasks&page=44&status=OPEN&spaceId=foreign"))).json();
  expect(result).toMatchObject({ canEdit: false, role: "VIEWER", page: 44 });
  const where = { status: "OPEN", spaceId: "current" };
  expect(db.actionTask.findMany).toHaveBeenCalledWith(expect.objectContaining({ where, take: 10, skip: 430 }));
  expect(db.actionTask.count).toHaveBeenCalledWith({ where });
  await dashboard(request("dashboard?section=tasks&task=abc"));
  expect(db.actionTask.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { spaceId: "current", id: "abc" } }));
  expect(db.dataset.aggregate).not.toHaveBeenCalled();
  expect(db.auditLog.findMany).not.toHaveBeenCalled();
});

it("limits recent activity to the workspace and excludes technical details", async () => {
  const event = { userId: "a", spaceId: "current", createdAt: new Date(), detail: { components: 3, prompt: "private" } };
  db.auditLog.findMany.mockResolvedValueOnce([
    { ...event, id: "e1", action: "canvas.save" }, { ...event, id: "e2", action: "analysis.create" },
  ]);
  db.user.findMany.mockResolvedValueOnce([{ id: "a", name: "Lin" }]);
  const { logs } = await (await dashboard(request("dashboard?spaceId=other"))).json();
  expect(db.auditLog.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { spaceId: "current" } }));
  expect(db.user.findMany).toHaveBeenCalledWith({ where: { id: { in: ["a"] } }, select: { id: true, name: true } });
  const common = { createdAt: event.createdAt.toISOString(), actor: "Lin", spaceName: "Team" };
  expect(logs).toEqual([{ ...common, id: "e1", action: "canvas.save", components: 3 }, { ...common, id: "e2", action: "analysis.create" }]);
});

it("does not replace missing actor names with private addresses or IDs", async () => {
  db.auditLog.findMany.mockResolvedValueOnce([{ id: "e", userId: "deleted", action: "dataset.edit", createdAt: new Date() }]);
  const { logs } = await (await dashboard(request("dashboard"))).json();
  expect(logs[0].actor).toBeNull();
  expect(logs[0]).not.toHaveProperty("userId");
});

it("retains the meaning of activity without returning member or task identifiers", async () => {
  const actions = [
    ["member.update", { role: "REMOVED" }, "移除了一名成员"],
    ["member.update", { role: "EDITOR" }, "更新了成员权限"],
    ["dataset.delete", { recoverable: true }, "将数据集移入了回收站"],
    ["task.update", { status: "DONE" }, "将任务标记为已完成"],
    ["task.update", { status: "OPEN" }, "将任务设为待办"],
    ["task.update", { assigneeId: "private" }, "调整了任务负责人"],
  ] as const;
  db.auditLog.findMany.mockResolvedValueOnce(actions.map(([action, detail], i) => ({
    action, id: String(i), userId: "u", createdAt: new Date(), detail: { ...detail, memberId: "private", email: "private" },
  })));
  const { logs } = await (await dashboard(request("dashboard"))).json();
  expect(JSON.stringify(logs)).not.toContain("private");
  actions.forEach(([, , verb], i) => expect(auditCopy(logs[i], "zh").verb).toBe(verb));
});
