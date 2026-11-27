CREATE TABLE `weather_cache` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `boards` ADD `device_hash` text;--> statement-breakpoint
CREATE UNIQUE INDEX `boards_device_hash_unique` ON `boards` (`device_hash`);