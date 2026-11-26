DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trade_date TEXT NOT NULL,
  status TEXT NOT NULL,
  strategy TEXT NOT NULL,
  expiry TEXT NOT NULL,
  lot_size INTEGER NOT NULL,
  capital REAL NOT NULL,
  costs REAL NOT NULL,
  sell_strike INTEGER NOT NULL,
  sell_entry REAL NOT NULL,
  buy_strike INTEGER NOT NULL,
  buy_entry REAL NOT NULL,
  net_credit_pts REAL NOT NULL,
  net_credit_rs REAL NOT NULL,
  entry_spot REAL,
  max_profit REAL NOT NULL,
  max_loss REAL NOT NULL,
  breakeven REAL NOT NULL,
  target_pnl REAL NOT NULL,
  stop_spread REAL NOT NULL,
  entered_at TEXT NOT NULL,
  exit_spot REAL,
  sell_exit REAL,
  buy_exit REAL,
  exit_reason TEXT,
  final_pnl REAL,
  final_pnl_pct REAL,
  capital_after REAL,
  settled_at TEXT
);
--> statement-breakpoint
CREATE TABLE snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trade_id INTEGER NOT NULL,
  spot REAL NOT NULL,
  prev_close REAL,
  day_high REAL,
  day_low REAL,
  quote_time INTEGER NOT NULL,
  fetched_at INTEGER NOT NULL,
  sell_current REAL NOT NULL,
  buy_current REAL NOT NULL,
  spread_value REAL NOT NULL,
  net_pnl REAL NOT NULL,
  net_pnl_pct REAL NOT NULL
);
