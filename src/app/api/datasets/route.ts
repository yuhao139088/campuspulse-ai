import { NextResponse } from "next/server";
import { workspaceAccess, apiFailure, ApiError } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { demoDatasets } from "@/lib/demo-data";

export async function GET() {
  try {
    const { user, space, role } = await workspaceAccess();
    if (user.demo) return NextResponse.json({ datasets: demoDatasets, source: "demo" });
    return NextResponse.json({ canEdit: ["OWNER","ADMIN","EDITOR"].includes(role), datasets: await prisma.dataset.findMany({ where: { spaceId: space.id }, select: { id:true, name:true, description:true, sourceType:true, rowCount:true, columnCount:true, healthScore:true, status:true, updatedAt:true }, orderBy: { updatedAt: "desc" } }), source: "postgres" });
  } catch (error) { return apiFailure(error); }
}

export async function POST() { return apiFailure(new ApiError(400, "Upload the original file using /api/import")); }
