import { NextResponse } from "next/server";
import { z } from "zod";
import { apiFailure, ApiError, workspaceAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request) {
  try {
    const { user, space } = await workspaceAccess();
    const id = z.string().trim().toUpperCase().regex(/^CP-[0-9A-F]{18}$/).parse(new URL(request.url).searchParams.get("id"));
    const entry = user.demo ? null : await prisma.moderationCase.findFirst({
      where: { id, userId: user.id, spaceId: space.id }, select: { id: true, status: true, decisionNote: true },
    });
    if (!entry) throw new ApiError(404, "Review case not found / 未找到该审核编号");
    return NextResponse.json(entry, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiFailure(error); }
}
