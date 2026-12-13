import { z } from "zod";

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const rows = z.array(z.number().int().positive());
const delta = z.object({ month, value: z.number().nullable(), percent: z.number().nullable() });
const observation = z.object({
  id: z.string(), name: z.string(), rowCount: z.number(), total: z.number().nullable(), count: z.number(),
  rowNumbers: rows, difference: z.number().nullable(),
  outliers: z.array(z.object({ row: z.number().int().positive(), value: z.number(), score: z.number() })),
  timeline: z.object({
    column: z.string(), excludedRows: z.number(), focus: month, current: z.number().nullable(),
    mom: delta, yoy: delta, forecast: delta.pick({ month: true, value: true }),
    months: z.array(z.object({ month, total: z.number().nullable(), rowCount: z.number(), rowNumbers: rows })),
    swings: z.array(z.object({ month, percent: z.number() })),
  }).nullable(),
});
export const comparisonSchema = z.object({
  metric: z.string(), rechecked: z.literal(true), sources: z.array(observation).min(1).max(4),
});
export type Comparison = z.infer<typeof comparisonSchema>;
export type AnalysisContext = { id: string; prompt: string; answer: string; metric?: string; month?: string };
export type AnalysisOptions = { datasetIds?: string[]; previous?: AnalysisContext };
