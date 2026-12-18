import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { pageAccount } from "@/lib/page-account";
import StatusPage from "./status-page";
import { WorkspaceIdentity } from "./workspace-shell";

type Props = { path: string; children: ReactNode; demo?: ReactNode };

export default async function WorkspacePage({ path, children, demo }: Props) {
  const account = await pageAccount();
  if (!account) redirect("/login?callbackUrl=" + encodeURIComponent(path));
  const { id, displayName, isDemo, platform, admin, light, motion } = account;
  if (path === "/platform" && !platform) return <StatusPage code={403}/>;
  return <WorkspaceIdentity name={displayName} userId={id} platform={platform} admin={admin} light={light} motion={motion}>
    {isDemo && demo ? demo : children}
  </WorkspaceIdentity>;
}
