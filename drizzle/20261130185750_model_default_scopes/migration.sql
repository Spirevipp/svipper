CREATE TABLE `scoped_model_defaults` (
	`scope` text PRIMARY KEY,
	`provider_id` text NOT NULL,
	`model_id` text NOT NULL,
	`variant` text
);
