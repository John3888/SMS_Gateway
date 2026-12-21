ALTER TABLE `ApplicationCredential`
    ADD COLUMN `tokenCipher` TEXT NULL,
    ADD COLUMN `tokenIv` CHAR(24) NULL,
    ADD COLUMN `tokenTag` CHAR(32) NULL;
