PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_tasks` (
	`id` text PRIMARY KEY,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'todo' NOT NULL,
	`priority` text DEFAULT 'normal' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "tasks_title_length" CHECK(length(trim("title")) between 1 and 160),
	CONSTRAINT "tasks_description_length" CHECK(length("description") <= 10000),
	CONSTRAINT "tasks_valid_status" CHECK("status" in ('todo', 'pending', 'in_progress', 'blocked', 'waiting_on_input', 'done')),
	CONSTRAINT "tasks_valid_priority" CHECK("priority" in ('low', 'normal', 'high')),
	CONSTRAINT "tasks_positive_revision" CHECK("revision" > 0)
);
--> statement-breakpoint
INSERT INTO `__new_tasks`(`id`, `title`, `description`, `status`, `priority`, `revision`, `created_at`, `updated_at`) SELECT `id`, `title`, `description`, `status`, `priority`, `revision`, `created_at`, `updated_at` FROM `tasks`;--> statement-breakpoint
DROP TABLE `tasks`;--> statement-breakpoint
ALTER TABLE `__new_tasks` RENAME TO `tasks`;--> statement-breakpoint
PRAGMA foreign_keys=ON;