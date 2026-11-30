CREATE TABLE `token_usage` (
	`session_id` text NOT NULL,
	`message_id` text NOT NULL,
	`chat_session_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`model_id` text NOT NULL,
	`account_id` text,
	`kind` text NOT NULL,
	`recorded_at` integer NOT NULL,
	`input` integer NOT NULL,
	`output` integer NOT NULL,
	`reasoning` integer NOT NULL,
	`cache_read` integer NOT NULL,
	`cache_write` integer NOT NULL,
	CONSTRAINT `token_usage_pk` PRIMARY KEY(`session_id`, `message_id`)
);
--> statement-breakpoint
CREATE TABLE `token_usage_runs` (
	`id` text PRIMARY KEY,
	`session_id` text NOT NULL,
	`opened_at` integer NOT NULL,
	`closed_at` integer,
	`retry_at` integer NOT NULL,
	`connections` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `token_usage_by_connection` ON `token_usage` (`kind`,`provider_id`,`account_id`,`model_id`);--> statement-breakpoint
CREATE INDEX `token_usage_runs_by_retry` ON `token_usage_runs` (`retry_at`);--> statement-breakpoint
CREATE INDEX `token_usage_runs_by_session` ON `token_usage_runs` (`session_id`);