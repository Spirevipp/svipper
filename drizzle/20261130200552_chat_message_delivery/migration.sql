ALTER TABLE `thread_messages` ADD `agent_delivery` text DEFAULT 'queue' NOT NULL;--> statement-breakpoint
ALTER TABLE `thread_messages` ADD `agent_position` integer;--> statement-breakpoint
ALTER TABLE `thread_messages` ADD `agent_dispatch_order` integer;--> statement-breakpoint
ALTER TABLE `thread_messages` ADD `agent_steer_of` integer;