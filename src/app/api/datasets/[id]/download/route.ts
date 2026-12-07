import { NextResponse } from "next/server";
import { workspaceAccess, apiFailure, ApiError } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { readObject } from "@/lib/storage";
import { rasterImageType } from "@/lib/raster-image";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { space } = await workspaceAccess();
    const { id } = await context.params;
    const dataset = await prisma.dataset.findFirst({ where: { id, spaceId: space.id } });
    if (!dataset?.objectKey) throw new ApiError(404, "Source file unavailable");
    const file = await readObject(dataset.objectKey);
    if (!file.bytes?.length) throw new ApiError(404, "Source file unavailable / 原文件不可用");
    const rasterType = rasterImageType(file.bytes);
    const inline = dataset.sourceType === "IMAGE" && Boolean(rasterType) && new URL(request.url).searchParams.get("preview") === "1";
    return new NextResponse(file.bytes as BodyInit, { headers: {
      "Content-Type": (inline ? rasterType : file.contentType) ?? "application/octet-stream",
      "Content-Disposition": (inline ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(dataset.name),
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) { return apiFailure(error); }
}
