"use client";
import { useEffect, useState } from "react";
import { RoundedSelect } from "@/components/rounded-select";
import { useActionDialog } from "@/components/action-dialog";
import { Notice, request, useResource, useText } from "./shared";

export default function WorkspaceControls() {
  const { text } = useText();
  const { ask, confirmation } = useActionDialog();
  const [failure, setFailure] = useState("");
  const { data, error } = useResource<{ spaces: { id: string; name: string; role: string }[]; active: string }>("/api/spaces");
  useEffect(() => {
    const theme = localStorage.getItem("campuspulse-theme");
    const motion = localStorage.getItem("campuspulse-motion");
    if (theme) document.documentElement.dataset.theme = theme;
    if (motion) document.documentElement.dataset.motion = motion;
  },[]);
  return <div className="workspace-controls">
    <label>{text("当前空间", "Workspace")}<RoundedSelect className="language-button" value={data?.active ?? ""} onChange={async (event) => {
      setFailure("");
      try { await request("/api/spaces", "PATCH", { id: event.target.value }); window.location.reload(); }
      catch (problem) { setFailure(problem instanceof Error ? problem.message : text("切换空间失败", "Could not switch workspace")); }
    }}>{data?.spaces.map((space) => <option value={space.id} key={space.id}>{space.name} · {space.role}</option>)}</RoundedSelect></label>
    <button className="language-button" onClick={() => ask({ title: text("创建社团空间", "Create club workspace"), input: { label: text("空间名称", "Workspace name") }, button: text("创建空间", "Create workspace"),
      run: async (name) => { await request("/api/spaces", "POST", { name }); window.location.reload(); },
    })}>{text("创建社团空间", "Create club workspace")}</button>
    <Notice error={failure || error}/>
    {confirmation}
  </div>;
}
