CREATE TABLE `WatchglassCaptureReceipt` (
  `id` VARCHAR(191) NOT NULL,
  `actorAccountId` VARCHAR(191) NOT NULL,
  `captureId` VARCHAR(191) NOT NULL,
  `document` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `WatchglassCaptureReceipt_actorAccountId_captureId_key` (`actorAccountId`, `captureId`),
  INDEX `WatchglassCaptureReceipt_actorAccountId_createdAt_idx` (`actorAccountId`, `createdAt`),
  CONSTRAINT `WatchglassCaptureReceipt_actorAccountId_fkey` FOREIGN KEY (`actorAccountId`) REFERENCES `UserAccount` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `WatchglassRecording` (
  `id` VARCHAR(191) NOT NULL,
  `ownerAccountId` VARCHAR(191) NOT NULL,
  `clientId` VARCHAR(191) NOT NULL,
  `protectedMediaId` VARCHAR(191) NOT NULL,
  `document` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `WatchglassRecording_ownerAccountId_clientId_key` (`ownerAccountId`, `clientId`),
  INDEX `WatchglassRecording_protectedMediaId_idx` (`protectedMediaId`),
  CONSTRAINT `WatchglassRecording_ownerAccountId_fkey` FOREIGN KEY (`ownerAccountId`) REFERENCES `UserAccount` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `WatchglassRecording_protectedMediaId_fkey` FOREIGN KEY (`protectedMediaId`) REFERENCES `ProtectedMedia` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
