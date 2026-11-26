import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const trades = sqliteTable("trades", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tradeDate: text("trade_date").notNull(), // YYYY-MM-DD IST
  status: text("status", { enum: ["open", "settled"] }).notNull(),
  strategy: text("strategy").notNull(),
  optionType: text("option_type", { enum: ["PE", "CE"] }).notNull().default("PE"),
  spreadKind: text("spread_kind", { enum: ["credit", "debit", "backspread", "condor", "calendar", "futuresproxy"] }).notNull().default("credit"),
  underlying: text("underlying").notNull().default("BANKNIFTY"), // index the trade is on: "BANKNIFTY" (Pots A–D) | "NIFTY" (research programme Pots E–H)
  leg3Strike: integer("leg3_strike"), // condor put wing: SELL leg strike
  leg3Entry: real("leg3_entry"),
  leg3Type: text("leg3_type"), // "PE" for the condor put legs
  leg3Side: text("leg3_side"), // "sell" | "buy"
  leg4Strike: integer("leg4_strike"), // condor put wing: BUY leg strike
  leg4Entry: real("leg4_entry"),
  leg4Type: text("leg4_type"),
  leg4Side: text("leg4_side"),
  breakeven2: real("breakeven2"), // second breakeven (condor upper breakeven); null for two-leg spreads
  pot: text("pot").notNull().default("a"), // capital pot: "a" = original chain, "b" = fresh ₹20,000, "c" = fresh ₹20,000 backspread
  netDebitPts: real("net_debit_pts"), // debit spreads + backspread (entry value in pts)
  netDebitRs: real("net_debit_rs"), // debit spreads + backspread
  stopPnl: real("stop_pnl"), // explicit P&L stop-loss when set (debit spreads + backspread)
  buyQty: integer("buy_qty"), // buy-leg quantity when it differs from lotSize (backspread: buy 70 vs base lot 35)
  sellExpiry: text("sell_expiry"), // sell leg's own expiry when it differs from `expiry` (diagonal spread); null = same expiry for both legs. `expiry` always holds the BUY leg's expiry.
  exitRule: text("exit_rule"), // exit rule text for futures-proxy positions (live-deployment sleeves); null for options trades
  note: text("note"), // card note shown on the position (gate / signal / risk note for live-deployment sleeves); null otherwise
  expiry: text("expiry").notNull(), // ISO string
  lotSize: integer("lot_size").notNull(),
  capital: real("capital").notNull(),
  costs: real("costs").notNull(),
  sellStrike: integer("sell_strike").notNull(),
  sellEntry: real("sell_entry").notNull(),
  buyStrike: integer("buy_strike").notNull(),
  buyEntry: real("buy_entry").notNull(),
  netCreditPts: real("net_credit_pts").notNull(),
  netCreditRs: real("net_credit_rs").notNull(),
  entrySpot: real("entry_spot"),
  maxProfit: real("max_profit").notNull(),
  maxLoss: real("max_loss").notNull(),
  breakeven: real("breakeven").notNull(),
  targetPnl: real("target_pnl").notNull(),
  stopSpread: real("stop_spread").notNull(),
  enteredAt: text("entered_at").notNull(),
  // exit fields
  exitSpot: real("exit_spot"),
  sellExit: real("sell_exit"),
  buyExit: real("buy_exit"),
  exitReason: text("exit_reason"), // target | stop-loss | close
  finalPnl: real("final_pnl"),
  finalPnlPct: real("final_pnl_pct"),
  capitalAfter: real("capital_after"),
  settledAt: text("settled_at"),
});

export const capitalFlows = sqliteTable("capital_flows", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  pot: text("pot").notNull(), // capital pot id, matching trades.pot ("a".."h", extensible); "POOL" = the Main Pool's own flows
  direction: text("direction", { enum: ["deposit", "withdraw"] }).notNull(),
  amount: real("amount").notNull(), // ₹ amount, always positive; direction carries the sign
  // The other side of a pool transfer: "POOL" on a pot flow funded from / returned to
  // the Main Pool, or the pot id on a POOL flow that distributed to / received a return
  // from that pot. Null for a plain deposit into / withdrawal out of the app.
  counterparty: text("counterparty"),
  createdAt: text("created_at").notNull(), // ISO timestamp of the adjustment
});

export const indexQuotes = sqliteTable("index_quotes", {
  key: text("key").primaryKey(), // "BANKNIFTY" | "NIFTY" | "SENSEX" — fixed strip order
  name: text("name").notNull(), // display name: "Bank Nifty" | "Nifty 50" | "Sensex"
  spot: real("spot").notNull(),
  prevClose: real("prev_close"),
  quoteTime: integer("quote_time").notNull(), // epoch seconds from Yahoo
  fetchedAt: integer("fetched_at").notNull(), // epoch ms
});

export const snapshots = sqliteTable("snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tradeId: integer("trade_id").notNull(),
  spot: real("spot").notNull(),
  prevClose: real("prev_close"),
  dayHigh: real("day_high"),
  dayLow: real("day_low"),
  quoteTime: integer("quote_time").notNull(), // epoch seconds from Yahoo
  fetchedAt: integer("fetched_at").notNull(), // epoch ms
  sellCurrent: real("sell_current").notNull(),
  buyCurrent: real("buy_current").notNull(),
  leg3Current: real("leg3_current"), // condor put-wing SELL leg modelled price
  leg4Current: real("leg4_current"), // condor put-wing BUY leg modelled price
  vix: real("vix"), // India VIX level used as sigma for NIFTY trades; null for Bank Nifty trades
  // Zerodha-style itemised charges for this valuation (open trades only);
  // null on snapshots stored before the charges model existed.
  chargesBrokerage: real("charges_brokerage"),
  chargesStt: real("charges_stt"),
  chargesExchange: real("charges_exchange"),
  chargesSebi: real("charges_sebi"),
  chargesStamp: real("charges_stamp"),
  chargesGst: real("charges_gst"),
  chargesTotal: real("charges_total"),
  spreadValue: real("spread_value").notNull(),
  netPnl: real("net_pnl").notNull(),
  netPnlPct: real("net_pnl_pct").notNull(),
});
