CREATE TABLE `GatewayApplication` (
    `id` VARCHAR(32) NOT NULL,
    `ratePerMinute` INTEGER NOT NULL DEFAULT 10,
    `burst` INTEGER NOT NULL DEFAULT 5,
    `dailyLimit` INTEGER NOT NULL DEFAULT 200,
    `maxPending` INTEGER NOT NULL DEFAULT 20,
    `webhookUrl` VARCHAR(2048) NULL,
    `webhookSecretCipher` TEXT NULL,
    `webhookSecretIv` CHAR(24) NULL,
    `webhookSecretTag` CHAR(32) NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `managed` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    INDEX `GatewayApplication_enabled_createdAt_idx`(`enabled`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `GatewayApplication` (`id`, `updatedAt`)
SELECT DISTINCT `applicationId`, CURRENT_TIMESTAMP(3)
FROM `ApplicationCredential`;

ALTER TABLE `ApplicationCredential`
    ADD CONSTRAINT `ApplicationCredential_applicationId_fkey`
    FOREIGN KEY (`applicationId`) REFERENCES `GatewayApplication`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;
