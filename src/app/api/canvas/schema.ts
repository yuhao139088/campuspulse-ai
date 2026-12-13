import { z } from "zod";
import { chartTypes, palettes, validChartShape } from "@/lib/charts";

export const chartFields = z.object({
  type: z.enum(chartTypes),
  category: z.string().trim().min(1),
  metric: z.string().trim(),
  aggregation: z.enum(["sum", "average", "count", "raw"]),
  secondary: z.string().trim().min(1).optional(),
  groupByMonth: z.boolean().optional(),
});

export const chartQuery = chartFields.refine(validChartShape);

export const canvasConfig = z.object({
  components: z.array(z.string().max(80)).max(30),
  chartType: z.string().max(80),
  datasetId: z.string().max(100).optional(),
  dashboard: z.boolean().optional(),
  charts: z.array(chartFields.extend({
    id: z.string().trim().min(1).max(80),
    title: z.string().trim().min(1).max(120),
    datasetId: z.string().max(100).optional(),
    palette: z.enum(palettes).optional(),
  }).refine(validChartShape)).max(30).refine((charts) => new Set(charts.map((chart) => chart.id)).size === charts.length).optional(),
});
