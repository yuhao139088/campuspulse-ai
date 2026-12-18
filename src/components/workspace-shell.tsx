"use client";

import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { signOut } from "next-auth/react";
import { ArrowLeft, ShieldCheck, BarChart3, FileBarChart, FolderKanban, Languages, LayoutDashboard, LogOut, Settings2, Sparkles, Users, WandSparkles } from "lucide-react";
import { appearanceKey, rememberPreference } from "@/lib/display-preferences";
import { useAppLocale } from "@/lib/locale";
import { useSiteSettings } from "@/components/site-settings";
import { useResource } from "@/components/production/shared";
import { WorkspaceSearch } from "@/components/production/workspace-search";
import WorkspaceControls, { type Spaces } from "@/components/production/workspace-controls";

const navigation = {
  zh: [["总览", "/dashboard", LayoutDashboard], ["数据空间", "/datasets", FolderKanban], ["AI 分析", "/analysis", WandSparkles], ["图表画布", "/canvas", BarChart3], ["报告中心", "/reports", FileBarChart], ["管理员空间", "/admin", Users]],
  en: [["Overview", "/dashboard", LayoutDashboard], ["Data spaces", "/datasets", FolderKanban], ["AI analysis", "/analysis", WandSparkles], ["Chart canvas", "/canvas", BarChart3], ["Reports", "/reports", FileBarChart], ["Admin space", "/admin", Users]],
} as const;

const pageCopy = {
  zh: { "/platform": ["平台管理", "管理全站服务、身份验证和用户权限。"], "/settings": ["系统设置", "管理个人偏好、工作空间默认值和 AI 服务连接状态。"], "/dashboard": ["总览", "把校园运营数据，转化成下一步行动。"], "/datasets": ["数据空间", "管理结构化数据与图片证据，保持每个结论都有来源。"], "/analysis": ["AI 分析", "用自然语言提问，查看计算过程和原始记录。"], "/canvas": ["图表画布", "把 AI 推荐的图表组合成可分享、可导出的数据故事。"], "/reports": ["报告中心", "把分析结论整理成团队能审阅、能分享、能继续执行的双语报告。"], "/admin": ["管理员空间", "管理成员、数据资产、AI 使用记录与工作空间安全策略。"] },
  en: { "/platform": ["Platform management", "Manage services, authentication and access across the site."], "/settings": ["System settings", "Manage personal preferences, workspace defaults and AI service connections."], "/dashboard": ["Overview", "Turn campus operations data into the next best action."], "/datasets": ["Data spaces", "Manage structured data and image evidence with traceable conclusions."], "/analysis": ["AI analysis", "Give an operational question to the Agent and receive an auditable answer."], "/canvas": ["Chart canvas", "Compose AI-recommended charts into a shareable data story."], "/reports": ["Reports", "Create bilingual reports your team can review and act on."], "/admin": ["Admin space", "Manage members, data assets, AI usage and workspace security policies."] },
} as const;

const Account = createContext({ name: "", admin: false, platform: false });

type Appearance = { userId: string; light: boolean; motion: boolean };
const Defaults = createContext<Appearance>({ userId: "", light: false, motion: true });
const change = "campuspulse-appearance";
const memory = new Map<string, string>();

function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(change, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(change, update);
  };
}

function read(key: string) {
  if (memory.has(key)) return memory.get(key);
  try { return localStorage.getItem(key); }
  catch { return null; }
}

function write(setting: "theme" | "motion", userId: string, value: string) {
  const key = "campuspulse-" + setting + ":" + userId;
  rememberPreference(appearanceKey(setting, userId), value);
  try { localStorage.setItem(key, value); memory.delete(key); }
  catch { memory.set(key, value); }
  window.dispatchEvent(new Event(change));
}

function useAppearanceValue(userId: string, key: string, fallback: string) {
  const scoped = key + ":" + userId;
  return useSyncExternalStore(subscribe, () => read(scoped) ?? read(key) ?? fallback, () => fallback);
}

export function useAppearance() {
  const { userId, light, motion } = useContext(Defaults);
  const theme = useAppearanceValue(userId, "campuspulse-theme", light ? "light" : "dark");
  const animation = useAppearanceValue(userId, "campuspulse-motion", motion ? "enabled" : "reduced");
  return {
    theme: theme === "light" ? "light" : "dark",
    motion: animation !== "reduced",
    setTheme: (value: "dark" | "light") => write("theme", userId, value),
    setMotion: (value: boolean) => write("motion", userId, value ? "enabled" : "reduced"),
  };
}

function ApplyAppearance() {
  const { userId } = useContext(Defaults);
  const { theme, motion } = useAppearance();
  useLayoutEffect(() => {
    for (const setting of ["theme", "motion"] as const) {
      const key = "campuspulse-" + setting;
      const saved = read(key + ":" + userId);
      const legacy = read(key);
      const value = saved ?? legacy;
      if (setting === "theme" ? value !== "light" && value !== "dark"
        : value !== "enabled" && value !== "reduced") continue;
      if (saved) rememberPreference(appearanceKey(setting, userId), saved);
      else if (legacy) write(setting, userId, legacy);
      if (legacy) {
        try { localStorage.removeItem(key); } catch { /* Storage is optional. */ }
      }
    }
  }, [userId]);
  useLayoutEffect(() => {
    const savedTheme = read("campuspulse-theme:" + userId);
    const savedMotion = read("campuspulse-motion:" + userId);
    document.documentElement.dataset.theme = savedTheme === "light" || savedTheme === "dark" ? savedTheme : theme;
    document.documentElement.dataset.motion = savedMotion === "reduced" || savedMotion === "enabled"
      ? savedMotion : motion ? "enabled" : "reduced";
  }, [theme, motion, userId]);
  return null;
}

export function WorkspaceIdentity({ name, admin, platform, children, ...defaults }: Appearance & { name: string; admin: boolean; platform: boolean; children: ReactNode }) {
  return <Account.Provider value={{ name, admin, platform }}>
    <Defaults.Provider value={defaults}><ApplyAppearance />{children}</Defaults.Provider>
  </Account.Provider>;
}

export function WorkspaceShell({ active, title, subtitle, children, platformNav, production = false }: { active: string; title: string; subtitle: string; children: ReactNode; platformNav?: ReactNode; production?: boolean }) {
  const site = useSiteSettings();
  const [locale, setLocale] = useAppLocale();
  const { name, admin: initialAdmin, platform } = useContext(Account);
  const { data, error } = useResource<Spaces>(platformNav ? "" : "/api/spaces");
  const space = data?.spaces.find((item) => item.id === data.active);
  const admin = data ? platform || space?.role === "OWNER" || space?.role === "ADMIN" : initialAdmin;
  const canEdit = !!data && (admin || space?.role === "EDITOR");
  const zh = locale === "zh";
  const displayName = name || (zh ? "我的账号" : "My account");
  const copy = production && title ? [title, subtitle] : pageCopy[locale][active as keyof typeof pageCopy.zh] ?? [title, subtitle];
  const items = navigation[locale].filter(([, href]) => href !== "/admin" || admin);

  const platformLink = (mobile: boolean) => platform && !platformNav && <a href="/platform" className={mobile ? "platform-link" : "nav-item platform-link"}>
    <ShieldCheck size={18} aria-hidden="true" /><span>{pageCopy[locale]["/platform"][0]}</span>
  </a>;
  return <main className={platformNav ? "app-shell production-workspace platform-page" : production ? "app-shell production-workspace" : "app-shell"}>
    <aside className="sidebar">
      <a href="/" className="brand" aria-label={zh ? "CampusPulse产品首页" : "CampusPulse product home"}>
        <div className="brand-mark"><Sparkles size={18} /></div>
        <div className="brand-copy"><div className="brand-title">{site.name}</div><div className="brand-subtitle">Campus intelligence</div></div>
      </a>
      {platformNav || <>
      <div className="nav-label">{zh ? "工作空间" : "Workspace"}</div>
      <nav className="nav-list" aria-label={zh ? "工作空间导航" : "Workspace navigation"}>
        {items.map(([label, href, Icon]) => <a key={href} href={href} aria-label={label} title={label} aria-current={active === href ? "page" : undefined} className={`nav-item ${active === href ? "active" : ""}`}><Icon size={18} aria-hidden="true" /><span>{href === "/admin" ? <><b className="nav-long-name">{label}</b><b className="nav-short-name">{zh ? "管理" : "Admin"}</b></> : label}</span></a>)}
        {!admin && <a className={`nav-item ${active === "/settings" ? "active" : ""}`} href="/settings" aria-current={active === "/settings" ? "page" : undefined}><Settings2 size={18}/><span>{zh ? "系统设置" : "Settings"}</span></a>}
        {platformLink(false)}
      </nav>
      </>}
      <div className="sidebar-foot">
        <a href="/settings" className="user-chip" aria-current={active === "/settings" ? "page" : undefined}>
          <div className="avatar" aria-hidden="true">{Array.from(displayName)[0]}</div>
          <div><div className="user-name" title={displayName}>{displayName}</div><div className="user-role">{zh ? "系统设置" : "Settings"}</div></div>
          <Settings2 size={18} aria-hidden="true"/>
        </a>
      </div>
    </aside>
    <section className="main-area"><div className="content">
      {site.announcement && <div className="site-announcement" role="status">{site.announcement}</div>}
      <header className="topbar">
        <div>
          {platformNav ? <a className="workspace-return" href="/admin"><ArrowLeft size={16} aria-hidden/>{zh ? "返回管理员空间" : "Back to admin space"}</a>
            : <div className="eyebrow workspace-heading">{zh ? "校园数据工作空间" : "Campus data workspace"}{platformLink(true)}</div>}
          <h1>{copy[0]}</h1><div className="intro">{copy[1]}</div></div>
        <div className="top-actions">
          <a href="/" className="language-button">{zh ? "产品首页" : "Product home"}</a>
          <button className="language-button" onClick={() => void signOut({ callbackUrl: "/" })}><LogOut size={13} />{zh ? "退出登录" : "Sign out"}</button>
          {admin && <a href="/settings" className="language-button mobile-settings" aria-label={zh ? "系统设置" : "Settings"}><Settings2 size={17}/></a>}
          <button className="language-button" onClick={() => setLocale(zh ? "en" : "zh")}><Languages size={14} />{zh ? "EN" : "中"}</button>
        </div>
      </header>
      {!platformNav && <WorkspaceControls data={data} error={error}>
        <WorkspaceSearch locale={locale} canEdit={canEdit} platform={platform} space={space?.name}/>
      </WorkspaceControls>}
      {children}
    </div></section>
  </main>;
}
