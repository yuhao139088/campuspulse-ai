import { getServerSession } from "next-auth";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { cache } from "react";
import { authOptions } from "@/lib/auth";
import { appearanceKey } from "./display-preferences";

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
    locale: valid ? prefs.locale : undefined,
    light: !!valid && prefs.theme === "light",
    motion: !valid || prefs.motion !== false,
  };
}

// Share only within this request. Both the document and the workspace must use
// the same verified account and initial appearance, including on a full reload.
export const pageAccount = cache(async () => {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return null;
  const { id, name, email } = session.user;
  const displayName = name?.trim() || email?.split("@")[0]?.trim() || "";
  const isDemo = id === "demo-user" && process.env.DEMO_AUTH_ENABLED === "true";
  const defaults = isDemo
    ? { admin: true, platform: false, light: false, motion: true, locale: undefined }
    : await workspaceDefaults(id);
  const jar = await cookies();
  const theme = jar.get(appearanceKey("theme", id))?.value;
  const motion = jar.get(appearanceKey("motion", id))?.value;
  const locale = defaults.locale;
  return {
    id, displayName, isDemo, admin: defaults.admin, platform: defaults.platform,
    locale: locale === "en" || locale === "zh" ? locale : undefined,
    light: theme === "light" || (theme !== "dark" && defaults.light),
    motion: motion === "enabled" || (motion !== "reduced" && defaults.motion),
  } as const;
});
