import { NextResponse } from "next/server";
import { workspaceKnowledge } from "@/lib/ai/workspace-knowledge";
import { apiFailure, workspaceAccess } from "@/lib/access";

export async function GET(request: Request) {
  try {
    const { space, user } = await workspaceAccess();
    const url = new URL(request.url);
    const query = (url.searchParams.get("q")?.trim() || "社团运营").slice(0, 2000);
    const locale = url.searchParams.get("locale") === "en" ? "en" : "zh";
    return NextResponse.json({ query, locale, results: await workspaceKnowledge(space.id, query, locale, user.demo) });
  } catch (error) { return apiFailure(error); }
}
