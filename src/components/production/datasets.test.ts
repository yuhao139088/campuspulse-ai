// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ProductionDatasets from "./datasets";

vi.mock("@/lib/locale", () => ({ useAppLocale: () => ["zh", vi.fn()] }));
vi.mock("@/components/workspace-shell", () => ({ WorkspaceShell: ({ children }: { children: unknown }) => children }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("places a named destructive action in the dataset card footer and confirms before deleting", async () => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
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
