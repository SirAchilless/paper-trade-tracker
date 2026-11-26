ALTER TABLE `trades` ADD COLUMN `underlying` text DEFAULT 'BANKNIFTY' NOT NULL;
--> statement-breakpoint
ALTER TABLE `trades` ADD COLUMN `leg3_strike` integer;
--> statement-breakpoint
ALTER TABLE `trades` ADD COLUMN `leg3_entry` real;
--> statement-breakpoint
ALTER TABLE `trades` ADD COLUMN `leg3_type` text;
--> statement-breakpoint
ALTER TABLE `trades` ADD COLUMN `leg3_side` text;
--> statement-breakpoint
ALTER TABLE `trades` ADD COLUMN `leg4_strike` integer;
--> statement-breakpoint
ALTER TABLE `trades` ADD COLUMN `leg4_entry` real;
--> statement-breakpoint
ALTER TABLE `trades` ADD COLUMN `leg4_type` text;
--> statement-breakpoint
ALTER TABLE `trades` ADD COLUMN `leg4_side` text;
--> statement-breakpoint
ALTER TABLE `trades` ADD COLUMN `breakeven2` real;
--> statement-breakpoint
ALTER TABLE `snapshots` ADD COLUMN `leg3_current` real;
--> statement-breakpoint
ALTER TABLE `snapshots` ADD COLUMN `leg4_current` real;
--> statement-breakpoint
ALTER TABLE `snapshots` ADD COLUMN `vix` real;
