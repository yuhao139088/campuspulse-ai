import JSZip from "jszip";
import { expect, it } from "vitest";
import { wordReport } from "./word";

it("exports native tables with formatted labels, escaped pipes and padded cells", async () => {
  const result = await wordReport("# Results\n\n| Name | Total |\n| --- | ---: |\n| A\\|B | **42** |\n| [Link](/internal) |\n\nEnd", "Report");
  const archive = await JSZip.loadAsync(result!);
  const xml = await archive.file("word/document.xml")!.async("string");
  expect(xml.match(/<w:tc>/g)).toHaveLength(6);
  expect(xml).toContain("<w:tblHeader");
  expect(xml).toContain("A|B");
  expect(xml).toContain("42");
  expect(xml).toContain("Link");
  expect(xml).not.toMatch(/internal|---:|\*\*42/);
  expect(xml.indexOf("End</w:t>")).toBeGreaterThan(xml.indexOf("</w:tbl>"));
});

it("bounds excessively wide tables", async () => {
  const md = "| a ".repeat(64) + "|\n" + "| --- ".repeat(64) + "|";
  expect(await wordReport(md, "Wide")).toBeNull();
});
