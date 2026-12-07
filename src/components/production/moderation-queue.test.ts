// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ModerationQueue } from "./moderation-queue";

vi.mock("@/lib/locale", () => ({ useAppLocale: () => ["zh", vi.fn()] }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("locates the case by number and displays the saved administrator decision", async () => {
  const id = "CP-000000000000000001";
  let status = "PENDING";
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
    const entry = { id, status, stage: "analysis_output", source: "ai", spaceId: "space-a", userId: "user-a", createdAt: "2026-12-07", content: { type: "text", text: "Synthetic evidence" } };
    if (options?.method === "PATCH") {
      expect(JSON.parse(String(options.body))).toEqual({ id, status: "APPROVED" });
      status = "APPROVED";
      return Response.json({ ok: true });
    }
    return Response.json(url.includes("?id=") ? { entry } : { entries: [] });
  }));
  render(createElement(ModerationQueue));
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: "审核编号" }), id);
  await user.click(screen.getByRole("button", { name: "按编号查询" }));
  expect(await screen.findByText("Synthetic evidence")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "审核通过" }));
  await user.click(screen.getByRole("button", { name: "保存裁决" }));
  expect(await screen.findByText("复核结果已保存")).toBeTruthy();
});
