-- CreateTable
CREATE TABLE `paid_model_usage` (
    `user_id` BIGINT NOT NULL,
    `day` DATE NOT NULL,
    `requests` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`user_id`, `day`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `paid_model_usage` ADD CONSTRAINT `paid_model_usage_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

