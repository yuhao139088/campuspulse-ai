import { describe, expect, it } from "vitest";
import { editTable, tableChange, type TableContent } from "./dataset-edits";

const original: TableContent = {
  columns: ["label", "value"], rows: [{ label: "A", value: 15 }, { label: "B", value: 20 }],
  dictionary: [{ field: "value", meaning: "Total", type: "number" }], fieldTypes: { value: "number" },
};
const edit = (args: object, limit = 10) => {
  const change = tableChange.parse({ action: "edit", version: 1, ...args });
  if (change.action !== "edit") throw new Error();
  return editTable(original, change, limit);
};
describe("dataset edits", () => {
  it("retains originals, duplicate rows, explicit types and field meanings", () => {
    const result = edit({ edits: [{ row: 1, field: "value", value: " invalid " }], added: [{ label: "A", value: "15" }, { value: "0" }] });
    expect(original.rows[1].value).toBe(20);
    expect(result.rows).toHaveLength(4);
    expect(result.rows[3]).toEqual({ label: null, value: "0" });
    expect(result.dictionary[1]).toMatchObject({ meaning: "Total", type: "number" });
    expect(result.profile).toMatchObject({ missingCells: 1, invalidCells: 1, qualityScore: 75 });
    expect(result.profile.issues).toContainEqual({ field: "value", kind: "invalid", count: 1, rows: [2] });
  });
  it.each([
    {}, { removed: [0, 0] }, { removed: [0, 1] }, { removed: [2] },
    { added: [{ value: " " }] }, { added: [{ other: "1" }] },
    { edits: [{ row: 0, field: "label", value: "A" }] },
    { edits: [{ row: 0, field: "other", value: "x" }] },
    { edits: [{ row: 1, field: "value", value: "2" }], removed: [1] },
    { edits: [{ row: 1, field: "value", value: "2" }, { row: 1, field: "value", value: "3" }] },
    { edits: [{ row: 2, field: "label", value: "x" }] },
    { edits: [{ row: 1, field: "label", value: "x".repeat(501) }] },
  ])("rejects invalid edit %#", args => expect(() => edit(args)).toThrow());
  it("enforces maximum growth while allowing replacements at the limit", () => {
    expect(() => edit({ added: [{ label: "C" }] }, 2)).toThrow();
    expect(edit({ removed: [1], added: [{ label: "C" }] }, 2).rows[1].label).toBe("C");
  });
  it("requires a version and forbids client-supplied rollback data", () => {
    expect(tableChange.safeParse({ action: "edit", removed: [1] }).success).toBe(false);
    expect(tableChange.safeParse({ action: "rollback", version: 3, target: 1, rows: [] }).success).toBe(false);
  });
});
