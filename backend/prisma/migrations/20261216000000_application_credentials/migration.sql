CREATE TABLE `ApplicationCredential` (
    `id` CHAR(36) NOT NULL,
    `applicationId` VARCHAR(32) NOT NULL,
    `tokenHash` CHAR(64) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revokedAt` DATETIME(3) NULL,
    UNIQUE INDEX `ApplicationCredential_tokenHash_key`(`tokenHash`),
    INDEX `ApplicationCredential_applicationId_active_idx`(`applicationId`, `active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
