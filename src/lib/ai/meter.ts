import { prisma } from "../prisma";
import { ApiError } from "../errors";
import type { AiConfig } from "../system-config";

export const meterDay = (now = Date.now()) => new Date(now + 8 * 3600000).toISOString().slice(0, 10);

export function bill(usage: { prompt_tokens?: number; completion_tokens?: number } | undefined, config: Pick<AiConfig, "inputPrice" | "outputPrice">) {
  const a = usage?.prompt_tokens, b = usage?.completion_tokens;
  const valid = (n?: number): n is number => n !== undefined && Number.isSafeInteger(n) && n >= 0;
  const metered = valid(a) && valid(b);
  const priced = metered && Boolean(config.inputPrice && config.outputPrice);
  return { input: metered ? a : 0, output: metered ? b : 0, metered: Number(metered), priced: Number(priced),
    estimated: priced ? (a * config.inputPrice! + b * config.outputPrice!) / 1000000 : 0 };
}

export async function reserveAttempt(actor: string, model: string, limit = 0) {
  const day = meterDay();
  await prisma.$transaction(async tx => {
    if (limit && actor !== "@service") {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${actor} FOR UPDATE`;
      const [{count}] = await tx.$queryRaw<{count: number}[]>`SELECT COALESCE(SUM("calls"),0)::int AS count FROM "AiMeter" WHERE "day" = ${day}::date AND "actor" = ${actor}`;
      if (count >= limit) throw new ApiError(429, "Daily AI limit reached / 今日 AI 请求额度已用完，次日零点恢复");
    }
    await tx.$executeRaw`INSERT INTO "AiMeter" ("day","actor","model","calls") VALUES (${day}::date,${actor},${model},1)
      ON CONFLICT ("day","actor","model") DO UPDATE SET "calls"="AiMeter"."calls"+1`;
  });
  return async (usage: Parameters<typeof bill>[0], config: AiConfig) => {
    const v = bill(usage,config);
    await prisma.$executeRaw`UPDATE "AiMeter" SET "responses"="responses"+1,
      "input"="input"+${v.input}, "output"="output"+${v.output}, "priced"="priced"+${v.priced},
      "metered"="metered"+${v.metered}, "estimated"="estimated"+${v.estimated}
      WHERE "day" = ${day}::date AND "actor" = ${actor} AND "model" = ${model}`;
  };
}
