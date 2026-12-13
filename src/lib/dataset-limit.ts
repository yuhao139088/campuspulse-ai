import type { Prisma } from "@prisma/client";
import { ApiError } from "./errors";

export async function guardDatasetLimit(tx: Prisma.TransactionClient, ownerId: string) {
  const config = await tx.systemConfig.findUnique({ where: { id: "uploads" } });
  const limit = (config?.value as { datasetLimit?: number } | null)?.datasetLimit;
  if (!limit) return;
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${ownerId} FOR UPDATE`;
  if (await tx.dataset.count({ where: { ownerId } }) >= limit) {
    throw new ApiError(409, "Dataset quota reached / 数据集数量已达上限，请清理现有数据或联系管理员");
  }
}
