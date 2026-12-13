import type { Prisma } from "@prisma/client";

// Keep the evidence payload and model trace on the server.
export function reportView<T extends { content: Prisma.JsonValue }>(record: T) {
  const content = record.content as Prisma.JsonObject | null;
  return { ...record, content: {
    markdown: content?.markdown ?? "",
    template: content?.template,
    analysisId: content?.analysisId,
  } };
}
