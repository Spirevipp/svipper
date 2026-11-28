CREATE TABLE `thread_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`task_id` text NOT NULL,
	`request_id` text NOT NULL,
	`role` text NOT NULL,
	`text` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_thread_messages_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE CASCADE,
	CONSTRAINT "thread_messages_valid_role" CHECK("role" in ('user', 'assistant')),
	CONSTRAINT "thread_messages_text_length" CHECK(length(trim("text")) between 1 and 12000)
);
--> statement-breakpoint
ALTER TABLE `tasks` ADD `source_task_id` text REFERENCES tasks(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `thread_messages_by_request` ON `thread_messages` (`task_id`,`request_id`);