ALTER TABLE "ModerationCase" ADD COLUMN "decisionNote" TEXT;
CREATE TABLE "AiMeter" (
  "day" DATE NOT NULL, "actor" TEXT NOT NULL, "model" TEXT NOT NULL,
  "calls" INTEGER NOT NULL DEFAULT 0, "responses" INTEGER NOT NULL DEFAULT 0,
  "metered" INTEGER NOT NULL DEFAULT 0, "input" BIGINT NOT NULL DEFAULT 0, "output" BIGINT NOT NULL DEFAULT 0,
  "estimated" DOUBLE PRECISION NOT NULL DEFAULT 0, "priced" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY ("day","actor","model")
);
CREATE INDEX "Dataset_spaceId_updatedAt_idx" ON "Dataset"("spaceId", "updatedAt");
CREATE INDEX "Dataset_ownerId_idx" ON "Dataset"("ownerId");
CREATE INDEX "Analysis_datasetId_createdAt_idx" ON "Analysis"("datasetId", "createdAt");
CREATE INDEX "Report_spaceId_updatedAt_idx" ON "Report"("spaceId", "updatedAt");
