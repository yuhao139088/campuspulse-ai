import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { workspaceAccess, audit, apiFailure, ApiError } from "@/lib/access";
import { ingestFile, workbookSheets, importOptions } from "@/lib/ingestion";
import { prisma } from "@/lib/prisma";
import { guardDatasetLimit } from "@/lib/dataset-limit";
import { storeObject, removeObject } from "@/lib/storage";

export const runtime = "nodejs";
export async function POST(request: Request) {
  let objectKey: string | undefined;
  try {
    const { user, space } = await workspaceAccess(true);
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new ApiError(400, "File required");
    if (!file.size || file.size > 20 * 1024 * 1024) throw new ApiError(413, "File must be between 1 byte and 20 MB");
    if (form.get("inspect") === "sheets") return NextResponse.json({ sheets: await workbookSheets(file) });
    const sheet = form.get("sheet");
    const options = importOptions(form);
    const data = await ingestFile(file, form.get("locale") === "en" ? "en" : "zh", { userId: user.id, spaceId: space.id }, request.signal, typeof sheet === "string" ? sheet : undefined, options);
    const reviewRequired = data.sourceType === "IMAGE";
    objectKey = space.id + "/" + randomUUID() + "." + file.name.split(".").pop();
    await storeObject(objectKey, data.bytes, data.contentType);
    const content = { rows: data.rows, columns: data.columns, dictionary: data.dictionary, profile: data.profile, fieldTypes: data.fieldTypes, deduplicate: options.deduplicate, summary: data.summary, duplicates: data.duplicates, ocr: "ocr" in data ? data.ocr : null, mode: data.mode, ...("sourceSheet" in data && data.sourceSheet ? { sourceSheet: data.sourceSheet } : {}) };
    const dataset = await prisma.$transaction(async tx => {
      await guardDatasetLimit(tx, user.id);
      return tx.dataset.create({
      data: {
        name: file.name.slice(0, 120), description: data.summary.slice(0, 500), sourceType: data.sourceType,
        status: reviewRequired ? "PROCESSING" : "READY", rowCount: data.rows.length, columnCount: data.columns.length,
        healthScore: data.profile.qualityScore, objectKey, ownerId: user.id, spaceId: space.id,
        evidence: { create: { label: file.name, kind: reviewRequired ? "OCR" : "TABLE", content: content as unknown as Prisma.InputJsonValue } },
      },
      select: { id: true, name: true, description: true, sourceType: true, status: true, rowCount: true, columnCount: true, healthScore: true, updatedAt: true },
      });
    }, { timeout: 30000 });
    objectKey = undefined;
    await audit(user.id, space.id, "dataset.import", { datasetId: dataset.id, name: dataset.name, rows: dataset.rowCount, mode: data.mode });
    const ocr = "ocr" in data ? { text: data.ocr.text, method: data.ocr.method, model: data.ocr.model } : undefined;
    const evidence = [{ kind: reviewRequired ? "OCR" : "TABLE", content: { columns: data.columns, duplicates: data.duplicates, ocr } }];
    return NextResponse.json({ dataset: { ...dataset, evidence }, persistence: "postgres", aiMode: data.mode }, { status: 201 });
  } catch (error) {
    if (objectKey) await removeObject(objectKey).catch(() => undefined);
    return apiFailure(error);
  }
}
