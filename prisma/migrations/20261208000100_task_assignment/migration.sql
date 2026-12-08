ALTER TABLE "ActionTask"
  ADD COLUMN "assigneeId" TEXT,
  ADD COLUMN "dueOn" VARCHAR(10),
  ADD COLUMN "completionNote" TEXT,
  ADD COLUMN "completedAt" TIMESTAMP(3);

CREATE INDEX "ActionTask_spaceId_createdAt_idx" ON "ActionTask"("spaceId", "createdAt");
CREATE INDEX "WorkspaceReference_spaceId_id_idx" ON "WorkspaceReference"("spaceId", "id");
