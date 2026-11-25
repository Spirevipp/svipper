ALTER TABLE `improvements` ADD `retry_of` integer REFERENCES improvements(id);--> statement-breakpoint
CREATE UNIQUE INDEX `improvements_one_retry_per_run` ON `improvements` (`retry_of`);