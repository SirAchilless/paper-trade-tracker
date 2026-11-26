ALTER TABLE trades ADD COLUMN option_type TEXT NOT NULL DEFAULT 'PE';
--> statement-breakpoint
ALTER TABLE trades ADD COLUMN spread_kind TEXT NOT NULL DEFAULT 'credit';
--> statement-breakpoint
ALTER TABLE trades ADD COLUMN pot TEXT NOT NULL DEFAULT 'a';
--> statement-breakpoint
ALTER TABLE trades ADD COLUMN net_debit_pts REAL;
--> statement-breakpoint
ALTER TABLE trades ADD COLUMN net_debit_rs REAL;
--> statement-breakpoint
ALTER TABLE trades ADD COLUMN stop_pnl REAL;
