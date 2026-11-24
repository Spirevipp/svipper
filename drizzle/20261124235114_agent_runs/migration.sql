CREATE TABLE `agent_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`kind` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	CONSTRAINT "agent_runs_valid_kind" CHECK("kind" in ('BUILD', 'DISCUSS')),
	CONSTRAINT "agent_runs_valid_status" CHECK("status" in ('queued', 'running', 'done'))
);
--> statement-breakpoint
CREATE INDEX `agent_runs_by_queue` ON `agent_runs` (`kind`,`status`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_runs_one_running_build` ON `agent_runs` (`kind`) WHERE "agent_runs"."kind" = 'BUILD' and "agent_runs"."status" = 'running';