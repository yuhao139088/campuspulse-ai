import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import type { Nodes, Table as MarkdownTable } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);
const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];

function runs(node: Nodes, style: { bold?: boolean; italics?: boolean; strike?: boolean } = {}): TextRun[] {
  if (node.type === "break") return [new TextRun({ break: 1 })];
  if (node.type === "text" || node.type === "inlineCode" || node.type === "code") {
    return node.value.split("\n").map((text, index) => new TextRun({ text, ...style, break: index ? 1 : undefined }));
  }
  if (!("children" in node)) return [];
  const format = node.type === "strong" ? { bold: true } : node.type === "emphasis" ? { italics: true }
    : node.type === "delete" ? { strike: true } : {};
  return node.children.flatMap(child => runs(child, { ...style, ...format }));
}

function wordTable(node: MarkdownTable) {
  const columns = node.children[0].children.length;
  const rows = node.children.map((row, index) => new TableRow({
    tableHeader: index === 0,
    children: Array.from({ length: columns }, (_, i) => {
      const cell = row.children[i];
      const align = node.align?.[i];
      return new TableCell({
        shading: { fill: index === 0 ? "D9EDED" : index % 2 ? "FFFFFF" : "F3F7FA" },
        children: [new Paragraph({
          alignment: align === "right" ? AlignmentType.RIGHT : align === "center" ? AlignmentType.CENTER : AlignmentType.LEFT,
          children: cell ? runs(cell, { bold: index === 0 }) : [],
        })],
      });
    }),
  }));
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    margins: { top: 70, bottom: 70, left: 90, right: 90 },
    rows,
  });
}

export async function wordReport(markdown: string, title: string) {
  const children: (Paragraph | Table)[] = [];
  let cells = 0;
  for (const node of parser.parse(markdown).children) {
    if (node.type === "table") {
      // A sparse row can otherwise expand to thousands of empty cells.
      cells += node.children.length * node.children[0].children.length;
      if (cells > 20000 || node.children[0].children.length > 63) return null;
      children.push(wordTable(node));
    } else if (node.type === "list") {
      node.children.forEach((item, index) => children.push(new Paragraph({
        bullet: node.ordered ? undefined : { level: 0 },
        children: [...(node.ordered ? [new TextRun(String((node.start ?? 1) + index) + ". ")] : []), ...runs(item)],
      })));
    } else if (node.type !== "definition" && node.type !== "html") {
      children.push(new Paragraph({
        heading: node.type === "heading" ? headings[node.depth - 1] : undefined,
        children: runs(node),
      }));
    }
  }
  return Packer.toBuffer(new Document({ title, creator: "郑宇豪", lastModifiedBy: "郑宇豪", sections: [{ children }] }));
}
