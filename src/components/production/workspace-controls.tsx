"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Users, Plus } from "lucide-react";
import { RoundedSelect } from "@/components/rounded-select";
import { useActionDialog } from "@/components/action-dialog";
import { Notice, request, useText } from "./shared";
import styles from "./workspace.module.css";

export type Spaces = { user: { globalRole: string }; spaces: { id: string; name: string; role: string | null; isOwner: boolean }[]; active: string };

function reloadSpace() {
  const path = window.location.pathname;
  window.location.assign(path.startsWith("/datasets/") ? "/datasets" : path);
}

export default function WorkspaceControls({ data, error, children }: { data: Spaces | null; error: string; children: ReactNode }) {
  const { text } = useText();
  const { ask, confirmation } = useActionDialog();
  const [failure, setFailure] = useState("");
  const [switching, setSwitching] = useState(false);
  const active = data?.spaces.find((space) => space.id === data.active);
  const roles: Record<string, string> = {
    OWNER: text("所有者", "Owner"), ADMIN: text("空间管理员", "Workspace admin"),
    EDITOR: text("编辑者", "Editor"), VIEWER: text("查看者", "Viewer"),
    ADVISOR: text("指导教师", "Advisor"), PLATFORM_ADMIN: text("系统管理员", "System admin"),
  };
  const roleName = (role: string | null) => roles[role ?? "PLATFORM_ADMIN"] ?? text("成员", "Member");
  useEffect(() => {
    const theme = localStorage.getItem("campuspulse-theme");
    const motion = localStorage.getItem("campuspulse-motion");
    if (theme) document.documentElement.dataset.theme = theme;
    if (motion) document.documentElement.dataset.motion = motion;
  }, []);
  return <>
    <div className={`workspace-controls ${styles.controls}`}>
      <label>{text("当前空间", "Workspace")}<RoundedSelect aria-label={text("当前空间", "Workspace")} className="language-button" value={data?.active ?? ""} disabled={switching || !data?.spaces.length} onChange={async (event) => {
        setFailure("");
        setSwitching(true);
        try { await request("/api/spaces", "PATCH", { id: event.target.value }); reloadSpace(); }
        catch (problem) { setSwitching(false); setFailure(problem instanceof Error ? problem.message : text("切换空间失败", "Could not switch workspace")); }
      }}>{data?.spaces.map((space) => <option value={space.id} key={space.id}>
        {space.name}{!space.isOwner && text("（非本人空间）", " (Not your workspace)")}
        {" · "}{roleName(space.role)}
      </option>)}</RoundedSelect></label>
      <button className="language-button" disabled={switching} onClick={() => ask({
        title: text("创建社团空间", "Create club workspace"), input: { label: text("空间名称", "Workspace name") }, button: text("创建空间", "Create workspace"),
        run: async (name) => { await request("/api/spaces", "POST", { name }); reloadSpace(); },
      })}><Plus size={15}/>{text("创建社团空间", "Create club workspace")}</button>
      {children}
      {(failure || error) && <Notice error={failure || error}/>}
      {confirmation}
    </div>
    {active && !active.isOwner && <div className={styles.foreign} role="status">
      <Users size={16} aria-hidden="true"/><strong>{text("非本人空间", "Not your workspace")}</strong>
      <span title={active.name}>{active.name}</span>
      <small>{roleName(active.role)}{data?.user.globalRole === "ADMIN" && active.role && active.role !== "PLATFORM_ADMIN" && " · " + roles.PLATFORM_ADMIN}</small>
    </div>}
  </>;
}
