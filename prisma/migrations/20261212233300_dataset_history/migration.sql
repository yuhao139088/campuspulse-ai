-- History survives a trip through the recycle bin. Only live datasets are discoverable.
CREATE TABLE "DatasetRevision" (
  "spaceId" TEXT NOT NULL REFERENCES "Space"("id") ON DELETE CASCADE,
  "datasetId" TEXT NOT NULL,
  "version" INTEGER NOT NULL CHECK ("version" > 0),
  "content" JSONB NOT NULL,
  "description" TEXT,
  "rowCount" INTEGER NOT NULL,
  "healthScore" DOUBLE PRECISION,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("spaceId", "datasetId", "version")
);

CREATE TABLE "DatasetTrash" (
  "spaceId" TEXT NOT NULL REFERENCES "Space"("id") ON DELETE CASCADE,
  "datasetId" TEXT NOT NULL,
  "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deletedBy" TEXT NOT NULL,
  "dataset" JSONB NOT NULL,
  "evidence" JSONB NOT NULL,
  "analysisIds" TEXT[] NOT NULL,
  "reportIds" TEXT[] NOT NULL,
  PRIMARY KEY ("spaceId", "datasetId")
);
CREATE INDEX "DatasetTrash_space_time" ON "DatasetTrash" ("spaceId","deletedAt" DESC);
