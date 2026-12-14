ALTER TABLE `Subscription`
    ADD COLUMN `reloadDays` INTEGER NOT NULL DEFAULT 30;

UPDATE `Subscription` SET `reloadDays` = `durationDays`;

CREATE TABLE `SubscriptionReload` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `beforeSubscriptionId` CHAR(36) NOT NULL,
    `afterSubscriptionId` CHAR(36) NOT NULL,
    `daysAdded` INTEGER NOT NULL,
    `previousExpiry` DATE NOT NULL,
    `newExpiry` DATE NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `undoneAt` DATETIME(3) NULL,
    INDEX `SubscriptionReload_createdAt_idx`(`createdAt`),
    INDEX `SubscriptionReload_beforeSubscriptionId_idx`(`beforeSubscriptionId`),
    INDEX `SubscriptionReload_afterSubscriptionId_idx`(`afterSubscriptionId`),
    PRIMARY KEY (`id`),
    CONSTRAINT `SubscriptionReload_beforeSubscriptionId_fkey` FOREIGN KEY (`beforeSubscriptionId`) REFERENCES `Subscription`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT `SubscriptionReload_afterSubscriptionId_fkey` FOREIGN KEY (`afterSubscriptionId`) REFERENCES `Subscription`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
