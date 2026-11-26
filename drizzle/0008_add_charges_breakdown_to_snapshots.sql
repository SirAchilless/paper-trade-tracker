ALTER TABLE `snapshots` ADD COLUMN `charges_brokerage` real;
--> statement-breakpoint
ALTER TABLE `snapshots` ADD COLUMN `charges_stt` real;
--> statement-breakpoint
ALTER TABLE `snapshots` ADD COLUMN `charges_exchange` real;
--> statement-breakpoint
ALTER TABLE `snapshots` ADD COLUMN `charges_sebi` real;
--> statement-breakpoint
ALTER TABLE `snapshots` ADD COLUMN `charges_stamp` real;
--> statement-breakpoint
ALTER TABLE `snapshots` ADD COLUMN `charges_gst` real;
--> statement-breakpoint
ALTER TABLE `snapshots` ADD COLUMN `charges_total` real;
