import { workspaceAccess, ApiError } from "@/lib/access";

export async function manager() {
  const { user, space } = await workspaceAccess(true, true);
  if (user.demo) throw new ApiError(403, "Unavailable in demo / 演示环境不可用");
  return { spaceId: space.id, userId: user.id };
}
