import { describe, expect, it } from "vitest";
import { evidenceReport } from "@/lib/ai/evidence-report";
import { reportTemplate, rowEvidence } from "./template";
import { nextRun, periodicReport, periodWindow, reportFields, scheduleConfig } from "./periodic";
import { publicText } from "./privacy";

describe("report evidence", () => {
  const rows = Array.from({ length: 100 }, (_, i) => i + 1);
  it("marks both display and source truncation", () => {
    const evidence = rowEvidence(rows, 155, "/datasets/d", 10, "zh");
    expect(evidence).toContain("展示 10/100");
    expect(evidence).toContain("仅保存 100/155");
    expect(evidence).not.toContain("?row=11#");
  });
  it("keeps full saved evidence, template choices and verification caveats", () => {
    const markdown = evidenceReport("Title", "en", { prompt: "hidden", answer: "text", result: {
      partial: true, period: { column: "day", metric: "amount", periods: [{ month: "2026-01", rowNumbers: rows, total: 123, rowCount: 110, numericCount: 100, rowEvidenceVerified: true }] },
    }, dataset: { id: "d", name: "File" } }, reportTemplate.parse({ question: false, heading: "Review", introduction: "Intro" }));
    expect(markdown).toContain("?row=100#");
    expect(markdown).not.toContain("Incomplete");
    expect(markdown).not.toContain("hidden");
    expect(markdown).toContain("Intro\n\n## Review");
    expect(markdown).toContain("did not finish");
    expect(reportTemplate.safeParse({ rows: 10000 }).success).toBe(false);
  });
  it("removes internal references and common identifiers", () => {
    const sample = "# Report\n\n## Review question\n\nprivate\n\n## Analysis result\n\nHello a@example.test\n姓名 甲\n13800000000\n[12](/datasets/d?row=12)\n## Evidence\n\ninternal\n## Next actions\n\nCheck";
    expect(publicText(sample)).toContain("Check");
    expect(publicText(sample)).not.toMatch(/private|甲|internal|@|138|datasets/);
  });
});

describe("scheduled reporting", () => {
  const config = scheduleConfig.parse({ title: "Report", locale: "en", cadence: "weekly", date: "date", metric: "amount" });
  it("handles leap years and Shanghai boundary", () => {
    expect(periodWindow(new Date("2024-03-01"), "monthly")).toEqual({ start: "2024-02-01", end: "2024-02-29" });
    expect(nextRun(new Date("2026-12-31T23:59:59Z"), "monthly")).toEqual(new Date("2027-01-01"));
    expect(nextRun(new Date("2026-12-14"), "weekly")).toEqual(new Date("2026-12-21"));
  });
  it("excludes outside rows without renumbering and distinguishes missing values", () => {
    const report = periodicReport([{ date: "2026-12-06", amount: 9 }, { date: "2026-12-07", amount: 2 }, { date: "2026年12月13日", amount: null }, { date: "2026-12-14", amount: 9 }], "d", new Date("2026-12-14"), config);
    expect(report.markdown).toContain("total: 2 (1/2 valid)");
    expect(report.rows).toEqual([2]);
    expect(periodicReport([{ date: "2026-12-06", amount: 9 }, { date: "2026-12-07", amount: null }], "d", new Date("2026-12-14"), config).markdown).toContain("No valid values");
  });
  it("refuses sensitive and month-only fields for weekly jobs", () => {
    expect(reportFields([{ date: "", 学号: 123, email: "" }])).toEqual(["date"]);
    expect(() => periodicReport([{ date: "2026-12", amount: 3 }], "d", new Date(), config)).toThrow();
  });
});
