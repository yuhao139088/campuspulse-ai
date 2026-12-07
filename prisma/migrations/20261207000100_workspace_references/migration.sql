CREATE TABLE "WorkspaceReference" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkspaceReference_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WorkspaceReference_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "WorkspaceReference_spaceId_idx" ON "WorkspaceReference"("spaceId");
