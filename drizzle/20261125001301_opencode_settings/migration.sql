CREATE TABLE `opencode_settings` (
	`singleton` integer PRIMARY KEY,
	`provider_id` text NOT NULL,
	`model_id` text NOT NULL,
	`variant` text,
	CONSTRAINT "opencode_settings_singleton" CHECK("singleton" = 1)
);
