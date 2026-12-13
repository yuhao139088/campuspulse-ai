import type { ReactNode } from "react";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { WorkspaceIdentity } from "./workspace-shell";

type Props = { path: string; children: ReactNode; demo?: ReactNode };

export default async function WorkspacePage({ path, children, demo }: Props) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login?callbackUrl=" + encodeURIComponent(path));

  const { id, name, email } = session.user;
  const displayName = name?.trim() || email?.split("@")[0]?.trim() || "";
  const isDemo = id === "demo-user" && process.env.DEMO_AUTH_ENABLED === "true";
  return <WorkspaceIdentity name={displayName}>{isDemo && demo ? demo : children}</WorkspaceIdentity>;
}
