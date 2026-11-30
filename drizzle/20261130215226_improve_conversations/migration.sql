CREATE TABLE `improve_chats` (
	`id` text PRIMARY KEY,
	`task_id` text NOT NULL,
	`title` text,
	`created_at` integer NOT NULL,
	`model` text,
	`session_id` text,
	`context` text,
	CONSTRAINT `fk_improve_chats_task_id_improve_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `improve_tasks`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `improve_tasks` (
	`id` text PRIMARY KEY,
	`title` text,
	`description` text NOT NULL,
	`complete` integer DEFAULT false NOT NULL,
	`project` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `improvements` ADD `chat_id` text REFERENCES improve_chats(id);--> statement-breakpoint
CREATE INDEX `improve_chats_by_task` ON `improve_chats` (`task_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `improvements_by_chat` ON `improvements` (`chat_id`,`id`);
--> statement-breakpoint
CREATE TEMP TABLE improve_migration_roots AS
WITH RECURSIVE lineage(id, task_id) AS (
  SELECT run.id, run.request_id
  FROM improvements AS run
  WHERE run.retry_of IS NULL
  UNION ALL
  SELECT retry.id, lineage.task_id FROM improvements AS retry JOIN lineage ON retry.retry_of = lineage.id
)
SELECT * FROM lineage;
--> statement-breakpoint
INSERT INTO improve_tasks (id, description, complete, project, created_at)
SELECT root.request_id, root.prompt,
  coalesce((SELECT run.outcome = 'succeeded' FROM improvements AS run
    JOIN improve_migration_roots AS relation ON relation.id = run.id
    WHERE relation.task_id = root.request_id ORDER BY run.id DESC LIMIT 1), 0),
  root.project, root.queued_at
FROM improvements AS root WHERE root.retry_of IS NULL;
--> statement-breakpoint
INSERT INTO improve_chats (id, task_id, created_at, model, session_id)
SELECT run.request_id, relation.task_id, run.queued_at, run.model, run.session_id
FROM improvements AS run JOIN improve_migration_roots AS relation ON relation.id = run.id;
--> statement-breakpoint
UPDATE improvements SET chat_id = request_id;
--> statement-breakpoint
DROP TABLE improve_migration_roots;
