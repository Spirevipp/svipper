CREATE TABLE `task_chats` (
	`id` text PRIMARY KEY,
	`task_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`context` text NOT NULL,
	`summary` text,
	CONSTRAINT `fk_task_chats_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `task_chats` (`id`, `task_id`, `created_at`, `context`)
SELECT `id`, `id`, `created_at`, json_object('description', `description`, 'summaries', json_array()) FROM `tasks`;
--> statement-breakpoint
CREATE TABLE `__new_thread_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`chat_id` text NOT NULL,
	`request_id` text NOT NULL,
	`role` text NOT NULL,
	`text` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_thread_messages_chat_id_task_chats_id_fk` FOREIGN KEY (`chat_id`) REFERENCES `task_chats`(`id`) ON DELETE CASCADE,
	CONSTRAINT "thread_messages_valid_role" CHECK("role" in ('user', 'assistant')),
	CONSTRAINT "thread_messages_text_length" CHECK(length(trim("text")) between 1 and 12000)
);
--> statement-breakpoint
INSERT INTO `__new_thread_messages`(`id`, `chat_id`, `request_id`, `role`, `text`, `created_at`)
SELECT `id`, `task_id`, `request_id`, `role`, `text`, `created_at` FROM `thread_messages`;
--> statement-breakpoint
DROP TABLE `thread_messages`;--> statement-breakpoint
ALTER TABLE `__new_thread_messages` RENAME TO `thread_messages`;--> statement-breakpoint
CREATE UNIQUE INDEX `thread_messages_by_request` ON `thread_messages` (`chat_id`,`request_id`);--> statement-breakpoint
CREATE INDEX `task_chats_by_task` ON `task_chats` (`task_id`,`created_at`);
