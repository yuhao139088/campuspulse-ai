import type { ReactNode } from "react";
import { getServerSession } from "next-auth";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { WorkspaceIdentity } from "./workspace-shell";

type Props = { path: string; children: ReactNode; demo?: ReactNode };

async function adminNavigation(userId: string) {
  const spaceId = (await cookies()).get("campuspulse-space")?.value;
  // No selection or a stale membership falls back to the owned personal space, as in /api/spaces.
  if (!spaceId) return true;
  const membership = await prisma.membership.findUnique({
    where: { userId_spaceId: { userId, spaceId } },
    select: { role: true, user: { select: { globalRole: true } } },
  });
  return !membership || membership.user.globalRole === "ADMIN" || ["ADMIN", "OWNER"].includes(membership.role);
}

export default async function WorkspacePage({ path, children, demo }: Props) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login?callbackUrl=" + encodeURIComponent(path));

  const { id, name, email } = session.user;
  const displayName = name?.trim() || email?.split("@")[0]?.trim() || "";
  const isDemo = id === "demo-user" && process.env.DEMO_AUTH_ENABLED === "true";
  const admin = isDemo || await adminNavigation(id);
  return <WorkspaceIdentity name={displayName} admin={admin}>{isDemo && demo ? demo : children}</WorkspaceIdentity>;
}
