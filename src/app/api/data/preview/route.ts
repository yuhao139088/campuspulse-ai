import { NextResponse } from "next/server";
import { workspaceAccess, apiFailure, ApiError } from "@/lib/access";
import { importOptions, ingestFile } from "@/lib/ingestion";
export async function POST(request: Request) {
  try {
    const { user, space } = await workspaceAccess(true);
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || !file.size || file.size > 20 * 1024 * 1024) throw new ApiError(400, "Choose a nonempty file up to 20 MB / 请选择不超过 20 MB 的非空文件");
    const sheet = form.get("sheet");
    const data = await ingestFile(file, form.get("locale") === "en" ? "en" : "zh",
      user.demo ? undefined : { userId: user.id, spaceId: space.id }, request.signal,
      typeof sheet === "string" ? sheet : undefined, { ...importOptions(form), preview: true });
    return NextResponse.json({
      status: "READY", rowCount: data.rows.length, columnCount: data.columns.length,
      preview: { rows: data.rows.slice(0, 8), columns: data.columns },
      profile: data.profile, dictionary: data.dictionary, sourceSheet: "sourceSheet" in data ? data.sourceSheet : undefined,
      sourceType: data.sourceType, aiSummary: data.summary, healthScore: data.profile.qualityScore, aiMode: data.mode,
    });
  } catch (error) { return apiFailure(error); }
}
