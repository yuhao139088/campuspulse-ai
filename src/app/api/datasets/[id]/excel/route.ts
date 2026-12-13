import * as XLSX from "xlsx";
import type { Prisma } from "@prisma/client";
import { workspaceAccess, apiFailure, ApiError, audit } from "@/lib/access";
import { requireTable, revisionNumber } from "@/lib/dataset-edits";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { user, space } = await workspaceAccess();
    const { id } = await context.params;
    const version = revisionNumber.parse(Number(new URL(request.url).searchParams.get("version")));
    const [entry] = await prisma.$queryRaw<{ name: string; content: Prisma.JsonValue }[]>`
      SELECT d.name, COALESCE(v.content, e.content) AS content
      FROM "Dataset" d JOIN "Evidence" e ON e."datasetId" = d.id
      LEFT JOIN "DatasetRevision" v ON v."datasetId" = d.id AND v."spaceId" = d."spaceId" AND v.version = ${version}
      WHERE d.id = ${id} AND d."spaceId" = ${space.id} AND d.status = 'READY' AND e.kind IN ('TABLE','OCR')
        AND (v.version IS NOT NULL OR COALESCE((e.content->>'version')::int, 1) = ${version})
      ORDER BY e."createdAt", e.id LIMIT 1`;
    if (!entry) throw new ApiError(404, "Version unavailable / 数据版本不可用");
    const { columns, rows } = requireTable(entry.content);
    // This SheetJS release supports dense sheets but omits the flag from AOA2SheetOpts.
    const options: XLSX.AOA2SheetOpts & { dense: boolean } = { dense: true };
    const sheet = XLSX.utils.aoa_to_sheet([columns], options);
    for (let i = 0; i < rows.length; i += 500) {
      const values = rows.slice(i, i + 500).map(row => columns.map(field => {
        const value = Object.hasOwn(row, field) ? row[field] : null;
        if (typeof value === "string" && value.length > 32767) throw new ApiError(422, "Cell too long for Excel / 单元格超出 Excel 长度限制");
        return value ?? null;
      }));
      XLSX.utils.sheet_add_aoa(sheet, values, { origin: i + 1 });
    }
    sheet["!autofilter"] = { ref: XLSX.utils.encode_range({ r: 0, c: 0 }, { r: rows.length, c: columns.length - 1 }) };
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Data");
    const file = XLSX.write(book, { bookType: "xlsx", type: "buffer", compression: true });
    const name = entry.name.replace(/\.[^.]*$/, "").replace(/[\\/]/g, "_") + "-clean-v" + version + ".xlsx";
    await audit(user.id, space.id, "dataset.export", { datasetId: id, version, rowCount: rows.length });
    return new Response(file, { headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/'/g, "%27"),
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) { return apiFailure(error); }
}
