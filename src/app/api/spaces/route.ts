import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { currentUser, apiFailure, ApiError, audit } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { getPersonalSpace } from "@/lib/workspace";

export async function GET() {
  try {
    const user = await currentUser();
    if (user.demo) return NextResponse.json({ user, spaces: [{ id: "demo-space", name: "演示空间", role: "OWNER", isOwner: true }], active: "demo-space" });
    const personal = await getPersonalSpace(user.id);
    const memberships = await prisma.membership.findMany({ where: { userId: user.id }, include: { space: true } });
    const roles = new Map(memberships.map(({ spaceId, role }) => [spaceId, role]));
    const available = user.globalRole === "ADMIN"
      ? await prisma.space.findMany({ orderBy: { createdAt: "asc" } })
      : memberships.map(({ space }) => space);
    const spaces = available.map((space) => ({
      ...space,
      role: roles.get(space.id) ?? "PLATFORM_ADMIN",
      isOwner: roles.get(space.id) === "OWNER",
    })).sort((left, right) => Number(right.id === personal.id) - Number(left.id === personal.id)
      || Number(right.isOwner) - Number(left.isOwner));
    const cookieStore = await cookies();
    const requested = cookieStore.get("campuspulse-space")?.value;
    const active = spaces.find(({ id }) => id === requested)?.id ?? personal.id;
    if (requested && requested !== active) cookieStore.delete("campuspulse-space");
    return NextResponse.json({ user: { id: user.id, name: user.name, email: user.email, globalRole: user.globalRole }, spaces, active });
  } catch (error) { return apiFailure(error); }
}

export async function POST(request: Request) {
  try {
    const user = await currentUser();
    const { name } = z.object({ name: z.string().trim().min(2).max(80) }).parse(await request.json());
    const space = await prisma.space.create({ data: { name, slug: "club-" + crypto.randomUUID(), type: "CLUB", memberships: { create: { userId: user.id, role: "OWNER" } } } });
    await audit(user.id, space.id, "space.create", { name });
    (await cookies()).set("campuspulse-space", space.id, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" });
    return NextResponse.json({ space }, { status: 201 });
  } catch (error) { return apiFailure(error); }
}

export async function PATCH(request: Request) {
  try {
    const user = await currentUser();
    const { id } = z.object({ id: z.string().min(1) }).parse(await request.json());
    const accessible = user.demo ? id === "demo-space" : await prisma.space.findFirst({
      where: { id, ...(user.globalRole === "ADMIN" ? {} : { memberships: { some: { userId: user.id } } }) },
      select: { id: true },
    });
    if (!accessible) throw new ApiError(403, "No access to this workspace / 无权访问此空间");
    (await cookies()).set("campuspulse-space", id, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" });
    return NextResponse.json({ ok: true });
  } catch (error) { return apiFailure(error); }
}
