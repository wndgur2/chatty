-- CreateTable
CREATE TABLE `connector_connections` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT NULL,
    `guest_session_id` CHAR(36) NULL,
    `connector_id` VARCHAR(64) NOT NULL,
    `credentials` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `connector_connections_user_id_connector_id_key`(`user_id`, `connector_id`),
    UNIQUE INDEX `connector_connections_guest_session_id_connector_id_key`(`guest_session_id`, `connector_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `chatroom_connectors` (
    `chatroom_id` BIGINT NOT NULL,
    `connector_id` VARCHAR(64) NOT NULL,
    `allow_write` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`chatroom_id`, `connector_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `connector_connections` ADD CONSTRAINT `connector_connections_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `connector_connections` ADD CONSTRAINT `connector_connections_guest_session_id_fkey` FOREIGN KEY (`guest_session_id`) REFERENCES `guest_sessions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `chatroom_connectors` ADD CONSTRAINT `chatroom_connectors_chatroom_id_fkey` FOREIGN KEY (`chatroom_id`) REFERENCES `chatrooms`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

