CREATE TABLE `device_browser_sessions` (
	`hash` text PRIMARY KEY NOT NULL,
	`board_id` text NOT NULL,
	`generation` text NOT NULL,
	`kind` text NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON UPDATE no action ON DELETE no action
);
