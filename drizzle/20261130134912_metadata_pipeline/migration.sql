CREATE TABLE `metadata_jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`key` text NOT NULL UNIQUE,
	`kind` text NOT NULL,
	`task_id` text,
	`chat_id` text,
	`improvement_id` integer,
	`lease_until` integer,
	`attempt` integer DEFAULT 0 NOT NULL,
	`write_title` integer DEFAULT true NOT NULL,
	`regeneration` integer DEFAULT false NOT NULL,
	CONSTRAINT `fk_metadata_jobs_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_metadata_jobs_chat_id_task_chats_id_fk` FOREIGN KEY (`chat_id`) REFERENCES `task_chats`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_metadata_jobs_improvement_id_improvements_id_fk` FOREIGN KEY (`improvement_id`) REFERENCES `improvements`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `improvements` ADD `title` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `preview_description` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `summary` text;--> statement-breakpoint
CREATE INDEX `metadata_jobs_by_task` ON `metadata_jobs` (`task_id`,`kind`);--> statement-breakpoint
CREATE INDEX `metadata_jobs_by_chat` ON `metadata_jobs` (`chat_id`);--> statement-breakpoint
CREATE INDEX `metadata_jobs_by_improvement` ON `metadata_jobs` (`improvement_id`);