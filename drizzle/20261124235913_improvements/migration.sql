CREATE TABLE `improvements` (
	`id` integer PRIMARY KEY,
	`request_id` text NOT NULL UNIQUE,
	`prompt` text NOT NULL,
	`queued_at` integer NOT NULL,
	`session_id` text,
	`outcome` text,
	`detail` text,
	`finished_at` integer,
	CONSTRAINT `fk_improvements_id_agent_runs_id_fk` FOREIGN KEY (`id`) REFERENCES `agent_runs`(`id`) ON DELETE CASCADE,
	CONSTRAINT "improvements_prompt_length" CHECK(length(trim("prompt")) between 1 and 12000),
	CONSTRAINT "improvements_valid_outcome" CHECK("outcome" in ('succeeded', 'failed', 'interrupted'))
);
