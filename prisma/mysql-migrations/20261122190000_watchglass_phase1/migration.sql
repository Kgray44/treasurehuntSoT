-- CreateTable
CREATE TABLE `WatchglassWaypoint` (
    `id` VARCHAR(191) NOT NULL,
    `ownerAccountId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `archivedAt` DATETIME(3) NULL,

    INDEX `WatchglassWaypoint_ownerAccountId_createdAt_idx`(`ownerAccountId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WatchglassWaypointVersion` (
    `id` VARCHAR(191) NOT NULL,
    `waypointId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `type` VARCHAR(191) NOT NULL,
    `definition` JSON NOT NULL,
    `digest` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `WatchglassWaypointVersion_waypointId_version_key`(`waypointId`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WatchglassEvidenceSet` (
    `id` VARCHAR(191) NOT NULL,
    `versionId` VARCHAR(191) NOT NULL,
    `revision` INTEGER NOT NULL,
    `digest` VARCHAR(191) NOT NULL,
    `document` JSON NOT NULL,

    UNIQUE INDEX `WatchglassEvidenceSet_versionId_revision_key`(`versionId`, `revision`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WatchglassBuild` (
    `id` VARCHAR(191) NOT NULL,
    `versionId` VARCHAR(191) NOT NULL,
    `inputDigest` VARCHAR(191) NOT NULL,
    `input` JSON NOT NULL,
    `state` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `WatchglassBuild_versionId_inputDigest_key`(`versionId`, `inputDigest`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WatchglassPackage` (
    `id` VARCHAR(191) NOT NULL,
    `versionId` VARCHAR(191) NOT NULL,
    `digest` VARCHAR(191) NOT NULL,
    `inputDigest` VARCHAR(191) NOT NULL,
    `manifest` JSON NOT NULL,
    `signature` JSON NOT NULL,
    `state` VARCHAR(191) NOT NULL,
    `compatibility` VARCHAR(191) NOT NULL,
    `storageRef` VARCHAR(191) NULL,

    UNIQUE INDEX `WatchglassPackage_digest_key`(`digest`),
    INDEX `WatchglassPackage_versionId_inputDigest_idx`(`versionId`, `inputDigest`),
    UNIQUE INDEX `WatchglassPackage_id_versionId_digest_key`(`id`, `versionId`, `digest`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WatchglassCertification` (
    `id` VARCHAR(191) NOT NULL,
    `packageId` VARCHAR(191) NOT NULL,
    `revision` INTEGER NOT NULL,
    `state` VARCHAR(191) NOT NULL,
    `document` JSON NOT NULL,

    UNIQUE INDEX `WatchglassCertification_packageId_revision_key`(`packageId`, `revision`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WatchglassBinding` (
    `id` VARCHAR(191) NOT NULL,
    `chronicleId` VARCHAR(191) NOT NULL,
    `checkpointId` VARCHAR(191) NOT NULL,
    `versionId` VARCHAR(191) NOT NULL,
    `packageId` VARCHAR(191) NOT NULL,
    `packageDigest` VARCHAR(191) NOT NULL,
    `document` JSON NOT NULL,

    INDEX `WatchglassBinding_chronicleId_checkpointId_idx`(`chronicleId`, `checkpointId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WatchglassAttempt` (
    `id` VARCHAR(191) NOT NULL,
    `bindingId` VARCHAR(191) NOT NULL,
    `actorAccountId` VARCHAR(191) NOT NULL,
    `startedAt` DATETIME(3) NOT NULL,
    `deadlineAt` DATETIME(3) NOT NULL,
    `document` JSON NOT NULL,

    INDEX `WatchglassAttempt_bindingId_startedAt_idx`(`bindingId`, `startedAt`),
    INDEX `WatchglassAttempt_actorAccountId_idx`(`actorAccountId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WatchglassReceipt` (
    `id` VARCHAR(191) NOT NULL,
    `attemptId` VARCHAR(191) NOT NULL,
    `sequence` INTEGER NOT NULL,
    `correctionOfReceiptId` VARCHAR(191) NULL,
    `outcome` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL,
    `document` JSON NOT NULL,

    UNIQUE INDEX `WatchglassReceipt_correctionOfReceiptId_key`(`correctionOfReceiptId`),
    UNIQUE INDEX `WatchglassReceipt_attemptId_sequence_key`(`attemptId`, `sequence`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `WatchglassWaypoint` ADD CONSTRAINT `WatchglassWaypoint_ownerAccountId_fkey` FOREIGN KEY (`ownerAccountId`) REFERENCES `UserAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WatchglassWaypointVersion` ADD CONSTRAINT `WatchglassWaypointVersion_waypointId_fkey` FOREIGN KEY (`waypointId`) REFERENCES `WatchglassWaypoint`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WatchglassEvidenceSet` ADD CONSTRAINT `WatchglassEvidenceSet_versionId_fkey` FOREIGN KEY (`versionId`) REFERENCES `WatchglassWaypointVersion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WatchglassBuild` ADD CONSTRAINT `WatchglassBuild_versionId_fkey` FOREIGN KEY (`versionId`) REFERENCES `WatchglassWaypointVersion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WatchglassPackage` ADD CONSTRAINT `WatchglassPackage_versionId_fkey` FOREIGN KEY (`versionId`) REFERENCES `WatchglassWaypointVersion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WatchglassCertification` ADD CONSTRAINT `WatchglassCertification_packageId_fkey` FOREIGN KEY (`packageId`) REFERENCES `WatchglassPackage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WatchglassBinding` ADD CONSTRAINT `WatchglassBinding_chronicleId_fkey` FOREIGN KEY (`chronicleId`) REFERENCES `Chronicle`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WatchglassBinding` ADD CONSTRAINT `WatchglassBinding_packageId_versionId_packageDigest_fkey` FOREIGN KEY (`packageId`, `versionId`, `packageDigest`) REFERENCES `WatchglassPackage`(`id`, `versionId`, `digest`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WatchglassAttempt` ADD CONSTRAINT `WatchglassAttempt_bindingId_fkey` FOREIGN KEY (`bindingId`) REFERENCES `WatchglassBinding`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WatchglassAttempt` ADD CONSTRAINT `WatchglassAttempt_actorAccountId_fkey` FOREIGN KEY (`actorAccountId`) REFERENCES `UserAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WatchglassReceipt` ADD CONSTRAINT `WatchglassReceipt_attemptId_fkey` FOREIGN KEY (`attemptId`) REFERENCES `WatchglassAttempt`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WatchglassReceipt` ADD CONSTRAINT `WatchglassReceipt_correctionOfReceiptId_fkey` FOREIGN KEY (`correctionOfReceiptId`) REFERENCES `WatchglassReceipt`(`id`) ON DELETE NO ACTION ON UPDATE CASCADE;
