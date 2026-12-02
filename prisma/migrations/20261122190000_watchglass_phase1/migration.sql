-- CreateTable
CREATE TABLE "WatchglassWaypoint" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" DATETIME,
    CONSTRAINT "WatchglassWaypoint_ownerAccountId_fkey" FOREIGN KEY ("ownerAccountId") REFERENCES "UserAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WatchglassWaypointVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "waypointId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "digest" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WatchglassWaypointVersion_waypointId_fkey" FOREIGN KEY ("waypointId") REFERENCES "WatchglassWaypoint" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WatchglassEvidenceSet" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "versionId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,
    "document" JSONB NOT NULL,
    CONSTRAINT "WatchglassEvidenceSet_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "WatchglassWaypointVersion" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WatchglassBuild" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "versionId" TEXT NOT NULL,
    "inputDigest" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "state" TEXT NOT NULL,
    CONSTRAINT "WatchglassBuild_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "WatchglassWaypointVersion" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WatchglassPackage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "versionId" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "inputDigest" TEXT NOT NULL,
    "manifest" JSONB NOT NULL,
    "signature" JSONB NOT NULL,
    "state" TEXT NOT NULL,
    "compatibility" TEXT NOT NULL,
    "storageRef" TEXT,
    CONSTRAINT "WatchglassPackage_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "WatchglassWaypointVersion" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WatchglassCertification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "packageId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "document" JSONB NOT NULL,
    CONSTRAINT "WatchglassCertification_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "WatchglassPackage" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WatchglassBinding" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "chronicleId" TEXT NOT NULL,
    "checkpointId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "packageDigest" TEXT NOT NULL,
    "document" JSONB NOT NULL,
    CONSTRAINT "WatchglassBinding_chronicleId_fkey" FOREIGN KEY ("chronicleId") REFERENCES "Chronicle" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WatchglassBinding_packageId_versionId_packageDigest_fkey" FOREIGN KEY ("packageId", "versionId", "packageDigest") REFERENCES "WatchglassPackage" ("id", "versionId", "digest") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WatchglassAttempt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "bindingId" TEXT NOT NULL,
    "actorAccountId" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL,
    "deadlineAt" DATETIME NOT NULL,
    "document" JSONB NOT NULL,
    CONSTRAINT "WatchglassAttempt_bindingId_fkey" FOREIGN KEY ("bindingId") REFERENCES "WatchglassBinding" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WatchglassAttempt_actorAccountId_fkey" FOREIGN KEY ("actorAccountId") REFERENCES "UserAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WatchglassReceipt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "attemptId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "correctionOfReceiptId" TEXT,
    "outcome" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL,
    "document" JSONB NOT NULL,
    CONSTRAINT "WatchglassReceipt_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "WatchglassAttempt" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WatchglassReceipt_correctionOfReceiptId_fkey" FOREIGN KEY ("correctionOfReceiptId") REFERENCES "WatchglassReceipt" ("id") ON DELETE NO ACTION ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "WatchglassWaypoint_ownerAccountId_createdAt_idx" ON "WatchglassWaypoint"("ownerAccountId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WatchglassWaypointVersion_waypointId_version_key" ON "WatchglassWaypointVersion"("waypointId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "WatchglassEvidenceSet_versionId_revision_key" ON "WatchglassEvidenceSet"("versionId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "WatchglassBuild_versionId_inputDigest_key" ON "WatchglassBuild"("versionId", "inputDigest");

-- CreateIndex
CREATE UNIQUE INDEX "WatchglassPackage_digest_key" ON "WatchglassPackage"("digest");

-- CreateIndex
CREATE INDEX "WatchglassPackage_versionId_inputDigest_idx" ON "WatchglassPackage"("versionId", "inputDigest");

-- CreateIndex
CREATE UNIQUE INDEX "WatchglassPackage_id_versionId_digest_key" ON "WatchglassPackage"("id", "versionId", "digest");

-- CreateIndex
CREATE UNIQUE INDEX "WatchglassCertification_packageId_revision_key" ON "WatchglassCertification"("packageId", "revision");

-- CreateIndex
CREATE INDEX "WatchglassBinding_chronicleId_checkpointId_idx" ON "WatchglassBinding"("chronicleId", "checkpointId");

-- CreateIndex
CREATE INDEX "WatchglassAttempt_bindingId_startedAt_idx" ON "WatchglassAttempt"("bindingId", "startedAt");

-- CreateIndex
CREATE INDEX "WatchglassAttempt_actorAccountId_idx" ON "WatchglassAttempt"("actorAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "WatchglassReceipt_correctionOfReceiptId_key" ON "WatchglassReceipt"("correctionOfReceiptId");

-- CreateIndex
CREATE UNIQUE INDEX "WatchglassReceipt_attemptId_sequence_key" ON "WatchglassReceipt"("attemptId", "sequence");
