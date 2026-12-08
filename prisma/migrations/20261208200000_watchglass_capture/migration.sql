CREATE TABLE "WatchglassCaptureReceipt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "actorAccountId" TEXT NOT NULL,
    "captureId" TEXT NOT NULL,
    "document" JSONB NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WatchglassCaptureReceipt_actorAccountId_fkey" FOREIGN KEY ("actorAccountId") REFERENCES "UserAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WatchglassCaptureReceipt_actorAccountId_captureId_key" ON "WatchglassCaptureReceipt"("actorAccountId", "captureId");
CREATE INDEX "WatchglassCaptureReceipt_actorAccountId_createdAt_idx" ON "WatchglassCaptureReceipt"("actorAccountId", "createdAt");

CREATE TABLE "WatchglassRecording" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerAccountId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "protectedMediaId" TEXT NOT NULL,
    "document" JSONB NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WatchglassRecording_ownerAccountId_fkey" FOREIGN KEY ("ownerAccountId") REFERENCES "UserAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WatchglassRecording_protectedMediaId_fkey" FOREIGN KEY ("protectedMediaId") REFERENCES "ProtectedMedia" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WatchglassRecording_ownerAccountId_clientId_key" ON "WatchglassRecording"("ownerAccountId", "clientId");
CREATE INDEX "WatchglassRecording_protectedMediaId_idx" ON "WatchglassRecording"("protectedMediaId");
