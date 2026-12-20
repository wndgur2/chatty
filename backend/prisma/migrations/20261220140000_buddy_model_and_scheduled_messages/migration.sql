-- AlterTable
ALTER TABLE `chatrooms`
    ADD COLUMN `chat_model` VARCHAR(255) NULL,
    ADD COLUMN `creativity` DOUBLE NULL,
    ADD COLUMN `reply_length` VARCHAR(16) NULL;

-- CreateTable
CREATE TABLE `scheduled_messages` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `chatroom_id` BIGINT NOT NULL,
    `content` TEXT NOT NULL,
    `send_at` DATETIME(3) NOT NULL,
    `repeat` VARCHAR(16) NOT NULL DEFAULT 'none',
    `timezone` VARCHAR(64) NOT NULL DEFAULT 'UTC',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `scheduled_messages_send_at_idx`(`send_at`),
    INDEX `scheduled_messages_chatroom_id_idx`(`chatroom_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `scheduled_messages` ADD CONSTRAINT `scheduled_messages_chatroom_id_fkey` FOREIGN KEY (`chatroom_id`) REFERENCES `chatrooms`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
