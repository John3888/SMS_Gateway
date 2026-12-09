CREATE TABLE `Subscription` (
    `id` CHAR(36) NOT NULL,
    `startDate` DATE NOT NULL,
    `durationDays` INTEGER NOT NULL,
    `smsTotal` INTEGER NOT NULL,
    `smsRemaining` INTEGER NOT NULL,
    `warnDays` INTEGER NOT NULL,
    `warnBelowPercent` INTEGER NOT NULL,
    `unlimited` BOOLEAN NOT NULL DEFAULT false,
    `alertPhone` VARCHAR(20) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    INDEX `Subscription_status_startDate_idx`(`status`, `startDate`),
    INDEX `Subscription_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SubscriptionAlert` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `subscriptionId` CHAR(36) NOT NULL,
    `kind` VARCHAR(24) NOT NULL,
    `scheduledAt` DATETIME(3) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'pending',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `jobId` CHAR(36) NULL,
    `error` VARCHAR(400) NULL,
    `sentAt` DATETIME(3) NULL,
    INDEX `SubscriptionAlert_status_scheduledAt_idx`(`status`, `scheduledAt`),
    UNIQUE INDEX `SubscriptionAlert_subscriptionId_kind_key`(`subscriptionId`, `kind`),
    PRIMARY KEY (`id`),
    CONSTRAINT `SubscriptionAlert_subscriptionId_fkey` FOREIGN KEY (`subscriptionId`) REFERENCES `Subscription`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
