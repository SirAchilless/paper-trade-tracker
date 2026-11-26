CREATE TABLE `index_quotes` (
	`key` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`spot` real NOT NULL,
	`prev_close` real,
	`quote_time` integer NOT NULL,
	`fetched_at` integer NOT NULL
);
