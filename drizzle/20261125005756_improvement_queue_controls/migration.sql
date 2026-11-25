ALTER TABLE `agent_runs` ADD `position` integer;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_improvements` (
	`id` integer PRIMARY KEY,
	`retry_of` integer,
	`request_id` text NOT NULL UNIQUE,
	`prompt` text NOT NULL,
	`queued_at` integer NOT NULL,
	`session_id` text,
	`outcome` text,
	`control` text,
	`detail` text,
	`finished_at` integer,
	CONSTRAINT `fk_improvements_id_agent_runs_id_fk` FOREIGN KEY (`id`) REFERENCES `agent_runs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_improvements_retry_of_improvements_id_fk` FOREIGN KEY (`retry_of`) REFERENCES `improvements`(`id`),
	CONSTRAINT "improvements_prompt_length" CHECK(length(trim("prompt")) between 1 and 12000),
	CONSTRAINT "improvements_valid_outcome" CHECK("outcome" in ('succeeded', 'failed', 'interrupted', 'skipped', 'stopped', 'cancelled')),
	CONSTRAINT "improvements_valid_control" CHECK("control" in ('stop', 'cancel'))
);
--> statement-breakpoint
INSERT INTO `__new_improvements`(`id`, `retry_of`, `request_id`, `prompt`, `queued_at`, `session_id`, `outcome`, `detail`, `finished_at`) SELECT `id`, `retry_of`, `request_id`, `prompt`, `queued_at`, `session_id`, `outcome`, `detail`, `finished_at` FROM `improvements`;--> statement-breakpoint
DROP TABLE `improvements`;--> statement-breakpoint
ALTER TABLE `__new_improvements` RENAME TO `improvements`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `improvements_one_retry_per_run` ON `improvements` (`retry_of`);