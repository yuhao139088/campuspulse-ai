import { prisma } from "../prisma";
import { retrieveKnowledge } from "./knowledge";

export type WorkspaceReference = { id: string; title: string; content: string; version: number };

const stopWords = new Set("the a an for from and or of to in on is are this that what how why using use please with about 可以 如何 请问 这个 数据 我们 是否".split(" "));
const equivalents: Record<string, string> = {
  attendance: "签到", "check-in": "签到", checkin: "签到", "check ins": "签到", 到场: "签到", 出席: "签到", 签到: "签到",
  budget: "预算", 预算: "预算", registration: "报名", registrations: "报名", 报名: "报名",
  privacy: "隐私", 隐私: "隐私", deidentification: "脱敏", "de-identification": "脱敏", 脱敏: "脱敏",
};
const segmenter = new Intl.Segmenter("zh", { granularity: "word" });

function terms(value: string) {
  const normalized = value.normalize("NFKC").toLowerCase();
  const matches = new Set([...segmenter.segment(normalized)]
    .filter(({ isWordLike, segment }) => isWordLike && segment.length > 1 && !stopWords.has(segment))
    .map(({ segment }) => equivalents[segment] ?? segment));
  for (const [term, canonical] of Object.entries(equivalents)) {
    if (/[^a-z -]/.test(term) ? normalized.includes(term) : new RegExp(`\\b${term}\\b`).test(normalized)) matches.add(canonical);
  }
  return matches;
}

export function rankWorkspaceReferences(query: string, references: WorkspaceReference[]) {
  const queryTerms = [...terms(query)];
  const documents = references.map((reference) => ({ reference, title: terms(reference.title), body: terms(reference.content) }));
  const weights = new Map(queryTerms.map((term) => [term, 1 + Math.log((documents.length + 1) / (documents.filter(({ title, body }) => title.has(term) || body.has(term)).length + 1))]));
  return documents.map(({ reference, title, body }) => {
    const matchedTerms = queryTerms.filter((term) => title.has(term) || body.has(term));
    const score = matchedTerms.reduce((sum, term) => sum + (weights.get(term) ?? 1) * (title.has(term) ? 3 : 1), 0);
    return { ...reference, source: "workspace" as const, matchedTerms, relevance: score };
  }).filter(({ relevance, matchedTerms }) => relevance >= 3 && matchedTerms.length > 0)
    .sort((left, right) => right.relevance - left.relevance || left.id.localeCompare(right.id)).slice(0, 3);
}

export async function workspaceKnowledge(spaceId: string, query: string, locale: "zh" | "en", demo = false, signal?: AbortSignal) {
  const references: WorkspaceReference[] = [];
  const queryTerms = [...terms(query)];
  if (!demo && queryTerms.length) {
    const batchSize = 100;
    let after: string | undefined;
    while (true) {
      signal?.throwIfAborted();
      const batch: WorkspaceReference[] = await prisma.workspaceReference.findMany({ where: { spaceId, ...(after ? { id: { gt: after } } : {}) }, orderBy: { id: "asc" }, take: batchSize, select: { id: true, title: true, content: true, version: true } });
      for (const reference of batch) {
        const referenceTerms = terms(`${reference.title}\n${reference.content}`);
        if (queryTerms.some((term) => referenceTerms.has(term))) references.push(reference);
      }
      if (batch.length < batchSize) break;
      after = batch.at(-1)?.id;
    }
  }
  return [...rankWorkspaceReferences(query, references), ...retrieveKnowledge(query, locale)].slice(0, 5);
}
