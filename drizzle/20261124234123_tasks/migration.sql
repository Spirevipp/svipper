CREATE TABLE `task_dependencies` (
	`task_id` text NOT NULL,
	`prerequisite_id` text NOT NULL,
	CONSTRAINT `task_dependencies_pk` PRIMARY KEY(`task_id`, `prerequisite_id`),
	CONSTRAINT `fk_task_dependencies_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_task_dependencies_prerequisite_id_tasks_id_fk` FOREIGN KEY (`prerequisite_id`) REFERENCES `tasks`(`id`) ON DELETE RESTRICT,
	CONSTRAINT "task_dependencies_distinct_tasks" CHECK("task_id" <> "prerequisite_id")
);
--> statement-breakpoint
CREATE TABLE `task_tags` (
	`task_id` text NOT NULL,
	`tag` text NOT NULL,
	CONSTRAINT `task_tags_pk` PRIMARY KEY(`task_id`, `tag`),
	CONSTRAINT `fk_task_tags_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE CASCADE,
	CONSTRAINT "task_tags_length" CHECK(length(trim("tag")) between 1 and 32)
);
--> statement-breakpoint
CREATE TABLE `tasks` (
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
	CONSTRAINT "tasks_valid_status" CHECK("status" in ('todo', 'in_progress', 'done')),
	CONSTRAINT "tasks_valid_priority" CHECK("priority" in ('low', 'normal', 'high')),
	CONSTRAINT "tasks_positive_revision" CHECK("revision" > 0)
);
--> statement-breakpoint
CREATE INDEX `task_dependencies_by_prerequisite` ON `task_dependencies` (`prerequisite_id`);