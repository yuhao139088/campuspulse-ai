// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { chartSeries, matchesFilters, type CanvasChart, type ChartFilter } from "@/lib/charts";
import ProductionCanvas from "./canvas";

vi.mock("@/lib/locale", () => ({ useAppLocale: () => ["en", vi.fn()] }));
vi.mock("@/components/workspace-shell", () => ({ WorkspaceShell: ({ children }: { children: unknown }) => children }));
vi.mock("@/components/action-dialog", () => ({ useActionDialog: () => ({}) }));
vi.mock("next/dynamic", () => ({
  default: () => ({ option, onEvents }: { option: { series: { name: string; connectNulls: boolean }[] }; onEvents: { click: (event: { dataIndex: number }) => void } }) =>
    createElement("button", { onClick: () => onEvents.click({ dataIndex: 0 }), "data-connect": String(option.series[0].connectNulls) }, "Point " + option.series[0].name),
}));

const rows = [{ date: "2026-10", city: "A", qty: 4, cost: 23 }, { date: "2026-12", city: "B", qty: 7, cost: 56 }];
const charts: CanvasChart[] = [
  { id: "trend", title: "Orders", type: "line", category: "date", metric: "qty", aggregation: "sum", datasetId: "ds" },
  { id: "costs", title: "Expenses", type: "bar", category: "city", metric: "cost", aggregation: "sum", datasetId: "ds" },
];
const saved = vi.fn();
beforeEach(() => {
  saved.mockClear();
  const dataset = { id: "ds", name: "Data", status: "READY", rowCount: 2 };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/datasets") return Response.json({ datasets: [dataset] });
    if (url.startsWith("/api/datasets/")) return Response.json({ dataset, columns: Object.keys(rows[0]), numericColumns: ["qty", "cost"] });
    if (url === "/api/canvas/series") {
      const { charts: queries, filters } = JSON.parse(String(init.body)) as { charts: CanvasChart[]; filters: ChartFilter[] };
      const matching = rows.filter((row) => matchesFilters(row, filters));
      return Response.json({
        datasetId: "ds", rowCount: matching.length, rowNumbers: matching.map((item) => rows.indexOf(item) + 1),
        series: queries.map((chart) => chartSeries(matching, chart)),
      });
    }
    if (init.method === "PUT") saved(JSON.parse(String(init.body)));
    return Response.json({ config: { datasetId: "ds", chartType: "trend", dashboard: true, charts } });
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("breaks lines at gaps and drills into the clicked card using the original row numbers", async () => {
  const { container } = render(createElement(ProductionCanvas));
  expect((await screen.findByText("Point qty")).getAttribute("data-connect")).toBe("false");
  expect(screen.getByText(/Missing months/).textContent).toContain("2026-11");
  fireEvent.click(screen.getByText("Point cost"));
  expect((await screen.findByText("#1")).getAttribute("href")).toBe("/datasets/ds?row=1#data-preview");
  expect(screen.queryByText("#2")).toBeNull();
  const breakdown = container.querySelector(".production-canvas select")!;
  fireEvent.change(breakdown, { target: { value: "date" } });
  await screen.findByText("Expenses · date");
  await screen.findByText("Point cost");
  expect(screen.queryByText("Point qty")).toBeNull();
  fireEvent.click(screen.getByText("Clear filters"));
  await screen.findByRole("heading", { name: "Expenses" });
  expect(screen.queryByText("#1")).toBeNull();
});

it("persists accessible reorder and palette changes without persisting filters", async () => {
  render(createElement(ProductionCanvas));
  fireEvent.click(await screen.findByRole("button", { name: "Move earlier Expenses" }));
  fireEvent.click(screen.getAllByRole("button", { name: "Sunset" })[0]);
  await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.objectContaining({
    dashboard: true, components: ["costs", "trend"], charts: [{ ...charts[1], palette: "sunset" }, charts[0]],
  })), { timeout: 2000 });
  expect(saved.mock.calls.at(-1)?.[0]).not.toHaveProperty("filters");
});
