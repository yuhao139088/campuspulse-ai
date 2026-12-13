// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ProductionDatasets from "./datasets";

vi.mock("@/lib/locale", () => ({ useAppLocale: () => ["zh", vi.fn()] }));
vi.mock("@/components/workspace-shell", () => ({ WorkspaceShell: ({ children }: { children: unknown }) => children }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

it("previews files individually, submits confirmed settings and skips the next file", async () => {
  const uploads: FormData[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const form = init.body as FormData;
    if (url === "/api/data/preview") {
      const count = form.get("deduplicate") === "true" ? 1 : 2;
      return Response.json({
        profile: { qualityScore: 100, rowCount: count, missingCells: 0, invalidCells: 0, duplicateRows: 1, outlierCells: 0, issues: [] },
        dictionary: [{ field: "code", type: "number" }],
        preview: { columns: ["code"], rows: Array(count).fill({ code: "001" }) },
      });
    }
    if (url === "/api/import") {
      uploads.push(form);
      return Response.json({ dataset: { status: "READY" } });
    }
    return Response.json({ datasets: [], canEdit: true });
  });
  const { container } = render(createElement(ProductionDatasets));
  await screen.findByRole("button", { name: "导入数据" });
  const files = ["one.csv", "two.csv"].map((name) => new File(["code\n001\n001"], name, { type: "text/csv" }));
  await userEvent.upload(container.querySelector<HTMLInputElement>('input[type="file"]')!, files);
  await screen.findByText("one.csv");
  expect(uploads).toHaveLength(0);
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  await userEvent.click(screen.getByRole("combobox", { name: "code 的字段类型" }));
  await userEvent.click(screen.getByRole("option", { name: "文本" }));
  await userEvent.click(screen.getByRole("checkbox"));
  await screen.findByText("1 行 · 1 列");
  await userEvent.click(screen.getByRole("button", { name: "确认导入" }));
  await screen.findByText("two.csv");
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "跳过此文件" }));
  await screen.findByText("已就绪 1 份 · 待校对图片 0 份");
  expect(uploads).toHaveLength(1);
  expect(uploads[0].get("fieldTypes")).toBe('{"code":"text"}');
  expect(uploads[0].get("deduplicate")).toBe("true");
});

it("places a named destructive action in the dataset card footer and confirms before deleting", async () => {
  const fetchMock = vi.fn(async () => Response.json({ datasets: [{ id: "club-a", name: "社团签到", sourceType: "CSV", status: "READY", rowCount: 10, columnCount: 2, healthScore: 100 }] }));
  vi.stubGlobal("fetch", fetchMock);
  render(createElement(ProductionDatasets));
  const remove = await screen.findByRole("button", { name: "删除数据集 社团签到" });
  expect(remove.closest(".dataset-card-actions")?.previousElementSibling?.classList.contains("progress-track")).toBe(true);
  expect(remove.classList.contains("danger-button")).toBe(true);
  await userEvent.click(remove);
  expect(screen.getByRole("dialog", { name: "删除数据集" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
