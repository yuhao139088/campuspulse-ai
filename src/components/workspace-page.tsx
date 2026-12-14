import type { ReactNode } from "react";
import { getServerSession } from "next-auth";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import StatusPage from "./status-page";
import { WorkspaceIdentity } from "./workspace-shell";

type Props = { path: string; children: ReactNode; demo?: ReactNode };

async function workspaceDefaults(userId: string) {
  const spaceId = (await cookies()).get("campuspulse-space")?.value;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      globalRole: true, preferences: true,
      memberships: { where: { spaceId: spaceId ?? "" }, select: { role: true }, take: 1 },
    },
  });
  const membership = user?.memberships[0];
  const prefs = user?.preferences;
  const valid = prefs && typeof prefs === "object" && !Array.isArray(prefs);
  return {
    platform: user?.globalRole === "ADMIN",
    admin: !membership || user?.globalRole === "ADMIN" || ["ADMIN", "OWNER"].includes(membership.role),
    light: !!valid && prefs.theme === "light",
    motion: !valid || prefs.motion !== false,
  };
}

export default async function WorkspacePage({ path, children, demo }: Props) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login?callbackUrl=" + encodeURIComponent(path));

  const { id, name, email } = session.user;
  const displayName = name?.trim() || email?.split("@")[0]?.trim() || "";
  const isDemo = id === "demo-user" && process.env.DEMO_AUTH_ENABLED === "true";
  const defaults = isDemo ? { admin: true, platform: false, light: false, motion: true } : await workspaceDefaults(id);
  if (path === "/platform" && !defaults.platform) return <StatusPage code={403}/>;
  return <WorkspaceIdentity name={displayName} userId={id} {...defaults}>{isDemo && demo ? demo : children}</WorkspaceIdentity>;
}
