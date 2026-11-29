ALTER TABLE `task_chats` ADD `session_id` text;--> statement-breakpoint
ALTER TABLE `thread_messages` ADD `agent_state` text;--> statement-breakpoint
ALTER TABLE `thread_messages` ADD `agent_lease_until` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `task_chats_by_session` ON `task_chats` (`session_id`);--> statement-breakpoint
CREATE INDEX `thread_messages_agent_queue` ON `thread_messages` (`agent_state`,`id`);