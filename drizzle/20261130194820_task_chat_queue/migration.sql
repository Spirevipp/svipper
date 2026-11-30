CREATE TABLE `execution_settings` (
	`singleton` integer PRIMARY KEY,
	`parallel_limit` integer NOT NULL,
	`override_ignores_limit` integer NOT NULL,
	CONSTRAINT "execution_settings_singleton" CHECK("singleton" = 1),
	CONSTRAINT "execution_settings_parallel_limit" CHECK("parallel_limit" between 1 and 32)
);
--> statement-breakpoint
ALTER TABLE `task_chats` ADD `mode` text DEFAULT 'build' NOT NULL;--> statement-breakpoint
ALTER TABLE `task_chats` ADD `worktree_directory` text;--> statement-breakpoint
ALTER TABLE `thread_messages` ADD `agent_override` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `thread_messages_by_lease` ON `thread_messages` (`agent_lease_until`) WHERE "thread_messages"."agent_lease_until" is not null;