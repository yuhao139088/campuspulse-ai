"use client";
import { useEffect, useState } from "react";
import { RoundedSelect } from "@/components/rounded-select";
import { useActionDialog } from "@/components/action-dialog";
import { Notice, request, useResource, useText } from "./shared";

export default function WorkspaceControls() {
  const { text } = useText();
  const { ask, confirmation } = useActionDialog();
  const [failure, setFailure] = useState("");
  const { data, error } = useResource<{ user: { globalRole: string }; spaces: { id: string; name: string; role: string; isOwner: boolean }[]; active: string }>("/api/spaces");
  useEffect(() => {
    const theme = localStorage.getItem("campuspulse-theme");
    const motion = localStorage.getItem("campuspulse-motion");
    if (theme) document.documentElement.dataset.theme = theme;
    if (motion) document.documentElement.dataset.motion = motion;
  },[]);
  return <div className="workspace-controls">
    <label>{text("当前空间", "Workspace")}<RoundedSelect aria-label={text("当前空间", "Workspace")} className="language-button" value={data?.active ?? ""} disabled={!data?.spaces.length} onChange={async (event) => {
      setFailure("");
      try { await request("/api/spaces", "PATCH", { id: event.target.value }); window.location.reload(); }
      catch (problem) { setFailure(problem instanceof Error ? problem.message : text("切换空间失败", "Could not switch workspace")); }
    }}>{data?.spaces.map((space) => <option value={space.id} key={space.id}>
      {space.name}{data.user.globalRole === "ADMIN" && !space.isOwner && text("（非本人空间）", " (Not your workspace)")}
      {" · "}{space.role === "PLATFORM_ADMIN" ? text("系统管理员", "System admin") : space.role}
    </option>)}</RoundedSelect></label>
    <button className="language-button" onClick={() => ask({ title: text("创建社团空间", "Create club workspace"), input: { label: text("空间名称", "Workspace name") }, button: text("创建空间", "Create workspace"),
      run: async (name) => { await request("/api/spaces", "POST", { name }); window.location.reload(); },
    })}>{text("创建社团空间", "Create club workspace")}</button>
    <Notice error={failure || error}/>
    {confirmation}
  </div>;
}
