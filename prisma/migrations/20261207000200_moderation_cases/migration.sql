CREATE TABLE "ModerationCase" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "content" TEXT NOT NULL,
    "resumeKey" TEXT,
    "resumeData" TEXT,
    "reviewerId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ModerationCase_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ModerationCase_spaceId_userId_stage_fingerprint_key" ON "ModerationCase"("spaceId", "userId", "stage", "fingerprint");
CREATE INDEX "ModerationCase_spaceId_userId_stage_resumeKey_idx" ON "ModerationCase"("spaceId", "userId", "stage", "resumeKey");
CREATE INDEX "ModerationCase_status_createdAt_idx" ON "ModerationCase"("status", "createdAt");
