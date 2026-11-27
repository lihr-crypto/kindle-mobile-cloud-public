CREATE TABLE `boards` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`config` text NOT NULL,
	`weather` text,
	`quota` text,
	`collector_hash` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `boards_token_hash_unique` ON `boards` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `boards_collector_hash_unique` ON `boards` (`collector_hash`);--> statement-breakpoint
CREATE TABLE `todos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`board_id` text NOT NULL,
	`title` text NOT NULL,
	`due_at` text,
	`priority` text DEFAULT 'normal' NOT NULL,
	`completed` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON UPDATE no action ON DELETE no action
);
