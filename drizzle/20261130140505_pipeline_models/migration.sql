CREATE TABLE `pipeline_models` (
	`job` text PRIMARY KEY,
	`provider_id` text NOT NULL,
	`model_id` text NOT NULL,
	`variant` text
);
