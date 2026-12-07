import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ systemValue: vi.fn(), callAI: vi.fn(), read: vi.fn(), write: vi.fn(), lookup: vi.fn(), gateway: vi.fn() }));
vi.mock("../../system-config", () => ({ systemValue: mocks.systemValue }));
vi.mock("../../ai/provider", () => ({ callAI: mocks.callAI }));
vi.mock("../../prisma", () => ({ prisma: { moderationCase: { findUnique: mocks.read, upsert: mocks.write, findFirst: mocks.lookup } } }));
vi.mock("../../access", () => ({ audit: async () => undefined }));
vi.mock("../moderation-gateway", async (importOriginal) => ({ ...await importOriginal<object>(), requestModeration: mocks.gateway }));

import { approvedModerationReplay, moderationSchema, reviewContent } from "../moderation";
import { decryptSecret, encryptSecret } from "../crypto";

const actor = { userId: "user-a", spaceId: "space-a" };
const id = "CP-000000000000000001";
const settings = { enabled: true, provider: "ai", endpoint: "", aiText: true, savedText: true, imageText: false, imageFile: false, failClosed: true, timeout: 2 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXTAUTH_SECRET", "local-moderation-test-secret");
  mocks.systemValue.mockResolvedValue(settings);
  mocks.read.mockResolvedValue(null);
  mocks.write.mockResolvedValue({ id, status: "PENDING" });
});
afterEach(() => vi.unstubAllEnvs());

describe("content moderation", () => {
  it("allows supported requests when disabled without sending private content", async () => {
    mocks.systemValue.mockResolvedValue({ ...settings, enabled: false });
    await reviewContent(actor, "aiText", "analysis_input", "sample");
    expect(mocks.callAI).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("queues AI-flagged results under an encrypted case number", async () => {
    mocks.callAI.mockResolvedValue({ content: '{"decision":"review"}' });
    await expect(reviewContent(actor, "aiText", "analysis_output", "flagged sample", undefined, { key: "request", data: { answer: "flagged sample" } })).rejects.toMatchObject({ status: 409, message: expect.stringContaining(id) });
    const { create } = mocks.write.mock.calls[0][0];
    expect(create).toMatchObject({ ...actor, stage: "analysis_output", source: "ai", id: expect.stringMatching(/^CP-[0-9A-F]{18}$/) });
    expect(create.content).not.toContain("flagged sample");
    expect(JSON.parse(decryptSecret(create.content))).toEqual({ type: "text", text: "flagged sample" });
    expect(JSON.parse(decryptSecret(create.resumeData))).toEqual({ answer: "flagged sample" });
  });

  it("reuses a human approval for the same content and denies a rejected case", async () => {
    mocks.read.mockResolvedValueOnce({ id, status: "APPROVED" }).mockResolvedValueOnce({ id, status: "REJECTED" });
    await reviewContent(actor, "savedText", "task_create", "approved");
    await expect(reviewContent(actor, "savedText", "task_create", "rejected")).rejects.toMatchObject({ status: 422, message: expect.stringContaining(id) });
    expect(mocks.callAI).not.toHaveBeenCalled();
  });

  it("opens only the approved snapshot for the original account and workspace", async () => {
    mocks.lookup.mockResolvedValue({ id, status: "APPROVED", resumeData: encryptSecret('{"answer":"approved"}') });
    expect(await approvedModerationReplay(actor, "analysis_output", "request")).toEqual({ answer: "approved" });
    expect(mocks.lookup).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ ...actor, stage: "analysis_output" }) }));
  });

  it("handles an unavailable provider according to admin settings", async () => {
    mocks.callAI.mockRejectedValue(new Error("offline"));
    await expect(reviewContent(actor, "aiText", "analysis_input", "sample")).rejects.toMatchObject({ status: 503 });
    mocks.systemValue.mockResolvedValue({ ...settings, failClosed: false });
    await expect(reviewContent(actor, "aiText", "analysis_input", "sample")).resolves.toBeUndefined();
  });

  it("supports a third-party verdict but rejects non-public endpoints", async () => {
    expect(moderationSchema.safeParse({ ...settings, provider: "gateway", endpoint: "https://127.0.0.1/review" }).success).toBe(false);
    expect(moderationSchema.safeParse({ ...settings, provider: "gateway", endpoint: "https://reviews.example.com/check" }).success).toBe(true);
    mocks.systemValue.mockResolvedValue({ ...settings, provider: "gateway", endpoint: "https://reviews.example.com/check" });
    mocks.gateway.mockResolvedValue("block");
    await expect(reviewContent(actor, "savedText", "task_create", "sample")).rejects.toMatchObject({ status: 409 });
  });
});
