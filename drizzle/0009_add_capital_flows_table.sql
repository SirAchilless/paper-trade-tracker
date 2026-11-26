CREATE TABLE `capital_flows` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`pot` text NOT NULL,
	`direction` text NOT NULL,
	`amount` real NOT NULL,
	`created_at` text NOT NULL
);
