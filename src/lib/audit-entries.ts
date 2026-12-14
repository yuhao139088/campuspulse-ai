import type { AuditLog } from "@prisma/client";
import { prisma } from "./prisma";

// Call only after selecting rows for the authorized scope. Never look up identities from detail.
export async function auditEntries(logs: AuditLog[], scope: "recent" | "workspace" | "platform", space?: { name: string }) {
  if (!logs.length) return [];
  const select = { id: true, name: true };
  const [users, spaces] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: [...new Set(logs.map(log => log.userId))] } }, select }),
    space ? [] : prisma.space.findMany({ where: { id: { in: [...new Set(logs.map(log => log.spaceId))] } }, select }),
  ]);
  const actors = new Map(users.map(user => [user.id, user.name?.trim() || null]));
  const names = new Map(spaces.map(item => [item.id, item.name]));
  return logs.map(log => {
    const { id, action, createdAt, detail } = log;
    const actor = actors.get(log.userId) || null;
    const spaceName = space?.name ?? names.get(log.spaceId) ?? null;
    if (scope !== "recent") return { ...log, actor, spaceName };
    // Derive a safe summary without forwarding user-supplied text or target identities.
    const summary = { id, action, createdAt, actor, spaceName };
    if (!detail || typeof detail !== "object" || Array.isArray(detail)) return summary;
    switch (action) {
      case "canvas.save": {
        const { components } = detail;
        if (typeof components === "number" && Number.isSafeInteger(components) && components >= 0) return { ...summary, components };
        break;
      }
      case "member.update":
        if (detail.role === "REMOVED") return { ...summary, outcome: "removed" };
        break;
      case "dataset.delete":
        if (detail.recoverable === true) return { ...summary, outcome: "trashed" };
        break;
      case "task.update":
        if (detail.status === "DONE") return { ...summary, outcome: "completed" };
        if (detail.status === "OPEN") return { ...summary, outcome: "opened" };
        if ("assigneeId" in detail) return { ...summary, outcome: "assignment" };
        break;
    }
    return summary;
  });
}
