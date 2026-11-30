ALTER TABLE `improvements` ADD `delivery` text DEFAULT 'queue' NOT NULL;--> statement-breakpoint
ALTER TABLE `improvements` ADD `steering_of` integer REFERENCES improvements(id);--> statement-breakpoint
ALTER TABLE `improvements` ADD `discarded` integer DEFAULT false NOT NULL;