CREATE TABLE "ReportShare" (
  "reportId" TEXT PRIMARY KEY REFERENCES "Report"(id) ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  "tokenHash" TEXT UNIQUE NOT NULL,
  snapshot TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ NOT NULL
);

CREATE TABLE "ReportSchedule" (
  id TEXT PRIMARY KEY,
  "spaceId" TEXT NOT NULL REFERENCES "Space"(id) ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  "datasetId" TEXT NOT NULL REFERENCES "Dataset"(id) ON DELETE CASCADE,
  config JSONB NOT NULL,
  "nextRun" TIMESTAMPTZ NOT NULL,
  "lastError" TEXT,
  "retryAt" TIMESTAMPTZ
);
CREATE INDEX "ReportSchedule_due" ON "ReportSchedule" ("nextRun");
CREATE INDEX "ReportSchedule_space" ON "ReportSchedule" ("spaceId");
