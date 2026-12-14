import { expect, it } from "vitest";
import { auditCopy } from "./audit-copy";

const entry = { id: "e", actor: "小林", createdAt: "2026-12-13T15:04:34Z", action: "canvas.save" };

it("reads both legacy canvas detail and recent activity counts, including zero", () => {
  expect(auditCopy({ ...entry, detail: { components: 0 } }, "zh")).toEqual({
    by: "小林", area: "图表画布", verb: "保存了画布（共 0 张图表）",
  });
  expect(auditCopy({ ...entry, components: 1 }, "en").verb).toBe("saved the canvas (1 chart)");
  expect(auditCopy({ ...entry, detail: { components: -1 } }, "zh").verb).toBe("保存了画布");
});

it("attributes scheduled jobs to the system and names the schedule owner", () => {
  expect(auditCopy({ ...entry, action: "report.scheduled" }, "zh").by).toBe("系统（由小林设置）");
});

it("uses neutral text for unknown actors and event codes", () => {
  for (const action of ["constructor", "__proto__", "dataset.unsupported"]) {
    const copy = auditCopy({ ...entry, actor: null, action, detail: null }, "zh");
    expect([copy.by, copy.verb]).toEqual(["未知用户", "进行了一项操作"]);
  }
});

it("distinguishes removals, follow-up analyses, review decisions and imports", () => {
  const describe = (action: string, detail: unknown) => auditCopy({ ...entry, action, detail }, "zh").verb;
  expect(describe("member.update", { role: "REMOVED" })).toContain("移除");
  expect(describe("analysis.create", { parentAnalysisId: "a", prompt: "private" })).toBe("完成了一次追问分析");
  expect(describe("platform.moderation.decision", { status: "REJECTED" })).toContain("驳回");
  expect(describe("dataset.import", { name: "参与.csv", rows: 8 })).toContain("「参与.csv」（8 行）");
});
