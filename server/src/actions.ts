import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import * as schema from "./schema";

// ---- Constants matching the external monitor exactly ----
const R = 0.065;
const SIGMA = 0.135;
const CLOSE_26NOV_MS = Date.UTC(2026, 10, 26, 10, 0, 0); // 26 Nov 2026 15:30 IST — both open trades square off at this close

type TradeRow = typeof schema.trades.$inferSelect;

// ---- Capital pots ----
// Starting capital per pot: Pots A–D began with a fresh ₹20,000 each, the
// research-programme Pots E–H with ₹25,000 each. Used for pots that have no
// trades yet (F and H are awaiting entry); a pot with trades derives its
// start from its earliest trade's capital instead.
const POT_START: Record<string, number> = {
  a: 20000, b: 20000, c: 20000, d: 20000,
  e: 25000, f: 25000, g: 25000, h: 25000,
  // Live Deployment sleeves (26 Nov 2026): ₹1,00,000 split equally across the
  // 21 strategies whose signal fired = ₹4,761.90 each. The armed intraday
  // sleeves (d1, d2, …) have no trades, so their cash comes from here.
  d18: 4761.9, d30: 4761.9, d20: 4761.9, d19: 4761.9, d24: 4761.9, d28: 4761.9,
  d5: 4761.9, d7: 4761.9, d4: 4761.9, d8: 4761.9,
  d1: 4761.9, d2: 4761.9, d3: 4761.9, d9: 4761.9, d10: 4761.9, d11: 4761.9,
  d12: 4761.9, d13: 4761.9, d14: 4761.9, d17: 4761.9, d16: 4761.9,
};

// ---- Black-Scholes (European, no dividends) ----
function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-0.5 * x * x);
  const p =
    d *
    t *
    (0.31938153 +
      t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
}

function bsPut(S: number, K: number, T: number, sigma: number = SIGMA): number {
  if (T <= 0) return Math.max(K - S, 0);
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (R + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  return K * Math.exp(-R * T) * normCdf(-d2) - S * normCdf(-d1);
}

function bsCall(S: number, K: number, T: number, sigma: number = SIGMA): number {
  if (T <= 0) return Math.max(S - K, 0);
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (R + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  return S * normCdf(d1) - K * Math.exp(-R * T) * normCdf(d2);
}

function legPrice(optionType: string, S: number, K: number, T: number, sigma: number = SIGMA): number {
  return optionType === "CE" ? bsCall(S, K, T, sigma) : bsPut(S, K, T, sigma);
}

// ---- Zerodha-style charges (open trades) ----
// Itemised round-trip charges at current Zerodha / NSE / Government of India
// rates, computed from the trade's actual premiums: the entry side uses the
// stored entry premiums, the exit side uses the current modelled leg values.
//   Brokerage  ₹20 per executed order (entry orders + exit orders; a leg
//              traded in multiple base lots — the backspread's 2-lot buy —
//              counts one order per base lot, so a 2-leg spread = 4 orders,
//              the backspread = 6, the 4-leg condor = 8)
//   STT        0.15% of premium on SELL-side turnover (sold legs at entry;
//              bought legs sold back at exit, at current modelled values)
//   Exchange   NSE transaction charges 0.03553% of total premium turnover
//   SEBI       ₹10 per crore = 0.0001% of total premium turnover
//   Stamp duty 0.003% of BUY-side premium turnover (bought legs at entry;
//              sold legs bought back at exit, at current modelled values)
//   GST        18% on (brokerage + exchange + SEBI)
// The total replaces the trade's flat stored `costs` in the live P&L of OPEN
// trades. Settled trades are never recomputed — their recorded figures stand.
type Charges = {
  brokerage: number;
  stt: number;
  exchange: number;
  sebi: number;
  stampDuty: number;
  gst: number;
  total: number;
};

function computeCharges(
  trade: TradeRow,
  current: { sell: number; buy: number; leg3: number | null; leg4: number | null },
): Charges {
  const lot = trade.lotSize;
  type Leg = { side: "buy" | "sell"; entry: number; now: number; qty: number };
  const legs: Leg[] =
    trade.spreadKind === "condor"
      ? [
          { side: "sell", entry: trade.sellEntry, now: current.sell, qty: lot },
          { side: "buy", entry: trade.buyEntry, now: current.buy, qty: lot },
          { side: "sell", entry: trade.leg3Entry ?? 0, now: current.leg3 ?? 0, qty: lot },
          { side: "buy", entry: trade.leg4Entry ?? 0, now: current.leg4 ?? 0, qty: lot },
        ]
      : [
          { side: "sell", entry: trade.sellEntry, now: current.sell, qty: lot },
          { side: "buy", entry: trade.buyEntry, now: current.buy, qty: trade.buyQty ?? lot },
        ];
  const orders = legs.reduce((s, l) => s + Math.max(1, Math.round(l.qty / lot)), 0) * 2; // entry + exit
  const brokerage = 20 * orders;
  const entrySell = legs.filter((l) => l.side === "sell").reduce((s, l) => s + l.entry * l.qty, 0);
  const exitSell = legs.filter((l) => l.side === "buy").reduce((s, l) => s + l.now * l.qty, 0);
  const stt = 0.0015 * (entrySell + exitSell);
  const entryTotal = legs.reduce((s, l) => s + l.entry * l.qty, 0);
  const exitTotal = legs.reduce((s, l) => s + l.now * l.qty, 0);
  const exchange = 0.0003553 * (entryTotal + exitTotal);
  const sebi = 0.000001 * (entryTotal + exitTotal);
  const entryBuy = legs.filter((l) => l.side === "buy").reduce((s, l) => s + l.entry * l.qty, 0);
  const exitBuy = legs.filter((l) => l.side === "sell").reduce((s, l) => s + l.now * l.qty, 0);
  const stampDuty = 0.00003 * (entryBuy + exitBuy);
  const gst = 0.18 * (brokerage + exchange + sebi);
  const total = brokerage + stt + exchange + sebi + stampDuty + gst;
  return { brokerage, stt, exchange, sebi, stampDuty, gst, total };
}

// Mark-to-model for one open trade.
// Credit spread: spreadValue = cost to close (sellLeg − buyLeg); P&L = (credit − spreadValue) × lot − charges total.
// Debit spread:  spreadValue = current value of the position (buyLeg − sellLeg); P&L = (spreadValue − debit) × lot − charges total.
// Backspread:    spreadValue = position value per base lot = (buyQty/lotSize) × buyLeg − sellLeg
//                (buyCurrent/sellCurrent stay per-single-contract prices, matching settleTrade's
//                buyExit = value of ONE bought leg); P&L = (spreadValue − entryValue) × lotSize − charges total.
// Diagonal:      a debit spread whose legs have DIFFERENT expiries — `expiry` is the buy leg's
//                expiry and `sellExpiry` (when set) is the sell leg's; each leg is priced with
//                its own time-to-expiry.
// Research programme (NIFTY underlying, sigma = live India VIX / 100, spot = live NIFTY):
// Condor:        four legs — sellStrike/buyStrike hold the CALL wing (sell lower / buy higher),
//                leg3/leg4 hold the PUT wing (sell higher / buy lower). spreadValue = cost to
//                close = [Call(sell) − Call(buy)] + [Put(leg3) − Put(leg4)];
//                P&L = (netCredit − spreadValue) × lot − charges total.
// Calendar:      same strike both legs, different expiries (priced exactly like the diagonal
//                debit branch): spreadValue = buyLeg(far) − sellLeg(near);
//                P&L = (spreadValue − netDebit) × lot − charges total.
// Futures proxy:   no option legs — a points position on the index itself.
//                spreadValue = spot − entrySpot (points); P&L = move × lot −
//                the trade's flat estimated charges (stored `costs`, ₹240);
//                sellCurrent carries the entry spot, buyCurrent the live spot.
function computeValuation(spot: number, nowMs: number, trade: TradeRow, sigma: number = SIGMA) {
  if (trade.spreadKind === "futuresproxy") {
    const entry = trade.entrySpot ?? spot;
    const move = spot - entry;
    const charges: Charges = { brokerage: 0, stt: 0, exchange: 0, sebi: 0, stampDuty: 0, gst: 0, total: trade.costs };
    return {
      sellCurrent: entry,
      buyCurrent: spot,
      leg3Current: null,
      leg4Current: null,
      spreadValue: move,
      netPnl: move * trade.lotSize - trade.costs,
      charges,
      T: 0,
    };
  }
  const buyExpiryMs = Date.parse(trade.expiry);
  const sellExpiryMs = trade.sellExpiry ? Date.parse(trade.sellExpiry) : buyExpiryMs;
  const tBuy = Math.max((buyExpiryMs - nowMs) / (365 * 24 * 3600 * 1000), 0);
  const tSell = Math.max((sellExpiryMs - nowMs) / (365 * 24 * 3600 * 1000), 0);
  const sellCurrent = legPrice(trade.optionType, spot, trade.sellStrike, tSell, sigma);
  const buyCurrent = legPrice(trade.optionType, spot, trade.buyStrike, tBuy, sigma);
  let leg3Current: number | null = null;
  let leg4Current: number | null = null;
  if (trade.spreadKind === "condor") {
    leg3Current = legPrice(trade.leg3Type ?? "PE", spot, trade.leg3Strike ?? 0, tSell, sigma);
    leg4Current = legPrice(trade.leg4Type ?? "PE", spot, trade.leg4Strike ?? 0, tSell, sigma);
  }
  // Live P&L is net of the itemised Zerodha-style charges total (computed
  // from entry premiums + current modelled exit values), not the flat
  // stored `costs` figure.
  const charges = computeCharges(trade, { sell: sellCurrent, buy: buyCurrent, leg3: leg3Current, leg4: leg4Current });
  let spreadValue: number;
  let netPnl: number;
  if (trade.spreadKind === "condor") {
    spreadValue = sellCurrent - buyCurrent + ((leg3Current ?? 0) - (leg4Current ?? 0));
    netPnl = (trade.netCreditPts - spreadValue) * trade.lotSize - charges.total;
  } else if (trade.spreadKind === "backspread") {
    const buyRatio = (trade.buyQty ?? trade.lotSize) / trade.lotSize;
    spreadValue = buyRatio * buyCurrent - sellCurrent;
    netPnl = (spreadValue - (trade.netDebitPts ?? 0)) * trade.lotSize - charges.total;
  } else if (trade.spreadKind === "debit" || trade.spreadKind === "calendar") {
    spreadValue = buyCurrent - sellCurrent;
    netPnl = (spreadValue - (trade.netDebitPts ?? 0)) * trade.lotSize - charges.total;
  } else {
    spreadValue = sellCurrent - buyCurrent;
    netPnl = (trade.netCreditPts - spreadValue) * trade.lotSize - charges.total;
  }
  return { sellCurrent, buyCurrent, leg3Current, leg4Current, spreadValue, netPnl, charges, T: tBuy };
}

// ---- Yahoo fetch ----
type YahooQuote = {
  spot: number;
  quoteTime: number;
  prevClose: number | null;
  dayHigh: number | null;
  dayLow: number | null;
};

async function fetchYahooQuote(encodedSymbol: string, label: string): Promise<YahooQuote> {
  const hosts = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];
  let lastErr: unknown = null;
  for (const host of hosts) {
    try {
      const res = await fetch(
        `https://${host}/v8/finance/chart/${encodedSymbol}?interval=1m&range=1d`,
        { headers: { "User-Agent": "Mozilla/5.0 (compatible; PaperTradeTracker/1.0)" } },
      );
      if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
      const json = (await res.json()) as {
        chart?: { result?: Array<{ meta?: Record<string, unknown> }> };
      };
      const meta = json.chart?.result?.[0]?.meta;
      if (!meta || typeof meta.regularMarketPrice !== "number") {
        throw new Error("Yahoo response missing regularMarketPrice");
      }
      return {
        spot: meta.regularMarketPrice as number,
        quoteTime:
          typeof meta.regularMarketTime === "number" ? (meta.regularMarketTime as number) : Math.floor(Date.now() / 1000),
        prevClose: typeof meta.chartPreviousClose === "number" ? (meta.chartPreviousClose as number) : null,
        dayHigh: typeof meta.regularMarketDayHigh === "number" ? (meta.regularMarketDayHigh as number) : null,
        dayLow: typeof meta.regularMarketDayLow === "number" ? (meta.regularMarketDayLow as number) : null,
      };
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(
    `Could not fetch ${label} from Yahoo Finance: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
  );
}

const fetchBankNifty = () => fetchYahooQuote("%5ENSEBANK", "Bank Nifty");
const fetchNifty = () => fetchYahooQuote("%5ENSEI", "NIFTY");
const fetchIndiaVix = () => fetchYahooQuote("%5EINDIAVIX", "India VIX");
const fetchSensex = () => fetchYahooQuote("%5EBSESN", "Sensex");

// ---- Index ticker strip (top of the app) ----
// Fixed order: Bank Nifty, Nifty 50, Sensex. Quotes come from the same Yahoo
// chart feed as the valuations; the latest successful quote per index is
// stored in index_quotes so getDashboard can show it without fetching.
const INDEX_DEFS = [
  { key: "BANKNIFTY", name: "Bank Nifty" },
  { key: "NIFTY", name: "Nifty 50" },
  { key: "SENSEX", name: "Sensex" },
] as const;

// ---- Seeding (exact verified figures from the trade specs; idempotent per trade) ----
async function ensureSeeded(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const existing = await db.select().from(schema.trades);
  const have = (tradeDate: string, strategy: string) =>
    existing.some((r) => r.tradeDate === tradeDate && r.strategy === strategy);

  const inserts: Array<typeof schema.trades.$inferInsert> = [];

  if (!have("2026-11-25", "Bull put credit spread")) {
    inserts.push({
      tradeDate: "2026-11-25",
      status: "settled",
      strategy: "Bull put credit spread",
      optionType: "PE",
      spreadKind: "credit",
      pot: "a",
      netDebitPts: null,
      netDebitRs: null,
      stopPnl: null,
      expiry: "2026-12-01T15:30:00+05:30",
      lotSize: 35,
      capital: 20000,
      costs: 120,
      sellStrike: 62700,
      sellEntry: 63,
      buyStrike: 62100,
      buyEntry: 18,
      netCreditPts: 45,
      netCreditRs: 1575,
      entrySpot: null,
      maxProfit: 1455,
      maxLoss: 19545,
      breakeven: 62655,
      targetPnl: 1000,
      stopSpread: 90,
      enteredAt: "2026-11-25T09:40:00+05:30",
      exitSpot: 63651.55,
      sellExit: 103.33,
      buyExit: 32.72,
      exitReason: "close",
      finalPnl: -1016,
      finalPnlPct: -5.08,
      capitalAfter: 18984,
      settledAt: "2026-11-25T15:30:00+05:30",
    });
  }

  if (!have("2026-11-26", "Bull put credit spread")) {
    inserts.push({
      tradeDate: "2026-11-26",
      status: "open",
      strategy: "Bull put credit spread",
      optionType: "PE",
      spreadKind: "credit",
      pot: "a",
      netDebitPts: null,
      netDebitRs: null,
      stopPnl: null,
      expiry: "2026-12-01T15:30:00+05:30",
      lotSize: 35,
      capital: 18984,
      costs: 120,
      sellStrike: 62700,
      sellEntry: 72.53,
      buyStrike: 62200,
      buyEntry: 24.94,
      netCreditPts: 47.59,
      netCreditRs: 1666,
      entrySpot: 63750,
      maxProfit: 1546,
      maxLoss: 15954,
      breakeven: 62652,
      targetPnl: 949,
      stopSpread: 95.2,
      enteredAt: "2026-11-26T09:40:00+05:30",
      exitSpot: null,
      sellExit: null,
      buyExit: null,
      exitReason: null,
      finalPnl: null,
      finalPnlPct: null,
      capitalAfter: null,
      settledAt: null,
    });
  }

  if (!have("2026-11-26", "Bull call spread")) {
    inserts.push({
      tradeDate: "2026-11-26",
      status: "open",
      strategy: "Bull call spread",
      optionType: "CE",
      spreadKind: "debit",
      pot: "b",
      netDebitPts: 241.83,
      netDebitRs: 8464,
      stopPnl: -1400,
      expiry: "2026-12-01T15:30:00+05:30",
      lotSize: 35,
      capital: 20000,
      costs: 120,
      sellStrike: 64200,
      sellEntry: 194.97,
      buyStrike: 63600,
      buyEntry: 436.8,
      netCreditPts: -241.83, // signed convention: negative = net debit paid
      netCreditRs: -8464,
      entrySpot: 63593,
      maxProfit: 12416,
      maxLoss: 8584,
      breakeven: 63842,
      targetPnl: 1000,
      stopSpread: 205.26, // spread value at which P&L = −₹1,400
      enteredAt: "2026-11-26T09:48:00+05:30",
      exitSpot: null,
      sellExit: null,
      buyExit: null,
      exitReason: null,
      finalPnl: null,
      finalPnlPct: null,
      capitalAfter: null,
      settledAt: null,
    });
  }

  // Fourth trade: same bull call spread scaled to 2 lots, funded by Pot B after
  // the first call trade settled (+₹2,007 → pot ₹22,007). Deduped on lotSize so
  // it never collides with the settled 1-lot call spread from the same day.
  if (
    !existing.some(
      (r) => r.tradeDate === "2026-11-26" && r.strategy === "Bull call spread" && r.lotSize === 70,
    )
  ) {
    inserts.push({
      tradeDate: "2026-11-26",
      status: "open",
      strategy: "Bull call spread",
      optionType: "CE",
      spreadKind: "debit",
      pot: "b",
      netDebitPts: 244.79,
      netDebitRs: 17135,
      stopPnl: -1540,
      expiry: "2026-12-01T15:30:00+05:30",
      lotSize: 70,
      capital: 22007,
      costs: 240,
      sellStrike: 64400,
      sellEntry: 199.7,
      buyStrike: 63800,
      buyEntry: 444.49,
      netCreditPts: -244.79, // signed convention: negative = net debit paid
      netCreditRs: -17135,
      entrySpot: 63806,
      maxProfit: 24625,
      maxLoss: 17375,
      breakeven: 64045,
      targetPnl: 2201,
      stopSpread: 226.22, // spread value at which P&L = −₹1,540
      enteredAt: "2026-11-26T09:59:00+05:30",
      exitSpot: null,
      sellExit: null,
      buyExit: null,
      exitReason: null,
      finalPnl: null,
      finalPnlPct: null,
      capitalAfter: null,
      settledAt: null,
    });
  }

  // Fifth trade: another 2-lot bull call spread in Pot B, funded with all the
  // capital left in the pot (₹25,648 after the 2-lot call trade settled at
  // +₹3,641). Deduped on buyStrike so it never collides with the earlier
  // 2-lot call spread (buy 63,800) from the same day.
  if (
    !existing.some(
      (r) => r.tradeDate === "2026-11-26" && r.strategy === "Bull call spread" && r.lotSize === 70 && r.buyStrike === 64000,
    )
  ) {
    inserts.push({
      tradeDate: "2026-11-26",
      status: "open",
      strategy: "Bull call spread",
      optionType: "CE",
      spreadKind: "debit",
      pot: "b",
      netDebitPts: 253.99,
      netDebitRs: 17779,
      stopPnl: -1795,
      expiry: "2026-12-01T15:30:00+05:30",
      lotSize: 70,
      capital: 25648,
      costs: 240,
      sellStrike: 64600,
      sellEntry: 212.34,
      buyStrike: 64000,
      buyEntry: 466.32,
      netCreditPts: -253.99, // signed convention: negative = net debit paid
      netCreditRs: -17779,
      entrySpot: 64047,
      maxProfit: 23981,
      maxLoss: 18019,
      breakeven: 64254,
      targetPnl: 2565,
      stopSpread: 231.8, // spread value at which P&L = −₹1,795
      enteredAt: "2026-11-26T11:00:00+05:30",
      exitSpot: null,
      sellExit: null,
      buyExit: null,
      exitReason: null,
      finalPnl: null,
      finalPnlPct: null,
      capitalAfter: null,
      settledAt: null,
    });
  }

  // Sixth trade: 2-lot bull call spread in Pot B, opened under the standing
  // stop-loss re-entry rule after trade 5 exited on stop-loss (−₹1,971 → pot
  // ₹23,677). Deduped on buyStrike so it never collides with the earlier
  // 2-lot call spreads (buy 63,800 / buy 64,000) from the same day.
  if (
    !existing.some(
      (r) => r.tradeDate === "2026-11-26" && r.strategy === "Bull call spread" && r.lotSize === 70 && r.buyStrike === 63900,
    )
  ) {
    inserts.push({
      tradeDate: "2026-11-26",
      status: "open",
      strategy: "Bull call spread",
      optionType: "CE",
      spreadKind: "debit",
      pot: "b",
      netDebitPts: 240.96,
      netDebitRs: 16867,
      stopPnl: -1657,
      expiry: "2026-12-01T15:30:00+05:30",
      lotSize: 70,
      capital: 23677,
      costs: 240,
      sellStrike: 64500,
      sellEntry: 193.55,
      buyStrike: 63900,
      buyEntry: 434.5,
      netCreditPts: -240.96, // signed convention: negative = net debit paid
      netCreditRs: -16867,
      entrySpot: 63890,
      maxProfit: 24893,
      maxLoss: 17107,
      breakeven: 64141,
      targetPnl: 2368,
      stopSpread: 220.7, // spread value at which P&L = −₹1,657
      enteredAt: "2026-11-26T11:10:00+05:30",
      exitSpot: null,
      sellExit: null,
      buyExit: null,
      exitReason: null,
      finalPnl: null,
      finalPnlPct: null,
      capitalAfter: null,
      settledAt: null,
    });
  }

  // Seventh trade: CALL RATIO BACKSPREAD in a NEW Pot C (fresh ₹20,000), a new
  // strategy entered on the dip at spot 63,838. SELL 1 lot (35) 63,800 CE @
  // ₹459.23 / BUY 2 lots (70) 64,200 CE @ ₹276.52 (modelled); entry value
  // 2×276.52 − 459.23 = 93.81 pts, net debit ₹3,283, costs ₹360.
  // Valuation: value = 2×Call(64200) − Call(63800); P&L = (value − 93.81) × 35 − 360.
  // Max loss ₹17,643 = worst expiry point (spot 64,200: value −400 pts).
  // Breakeven 64,704 = upper expiry breakeven (value needed 93.81 + 360/35 ≈ 104.1 pts).
  // Upside is open-ended, so maxProfit stores 0 and the UI labels it "Unlimited".
  // stopSpread 64.1 = position value at which P&L = −₹1,400.
  if (!have("2026-11-26", "Call ratio backspread")) {
    inserts.push({
      tradeDate: "2026-11-26",
      status: "open",
      strategy: "Call ratio backspread",
      optionType: "CE",
      spreadKind: "backspread",
      pot: "c",
      netDebitPts: 93.81,
      netDebitRs: 3283,
      stopPnl: -1400,
      buyQty: 70,
      expiry: "2026-12-01T15:30:00+05:30",
      lotSize: 35,
      capital: 20000,
      costs: 360,
      sellStrike: 63800,
      sellEntry: 459.23,
      buyStrike: 64200,
      buyEntry: 276.52,
      netCreditPts: -93.81, // signed convention: negative = net debit paid
      netCreditRs: -3283,
      entrySpot: 63838,
      maxProfit: 0, // open-ended upside — UI renders "Unlimited"
      maxLoss: 17643,
      breakeven: 64704,
      targetPnl: 2000,
      stopSpread: 64.1, // position value at which P&L = −₹1,400
      enteredAt: "2026-11-26T11:22:00+05:30",
      exitSpot: null,
      sellExit: null,
      buyExit: null,
      exitReason: null,
      finalPnl: null,
      finalPnlPct: null,
      capitalAfter: null,
      settledAt: null,
    });
  }

  // Eighth trade: 2-lot bull call spread in Pot B, opened under the standing
  // stop-loss re-entry rule after trade 6 exited on stop-loss (pot left at
  // ₹21,774.32). Deduped on buyStrike + capital so it never collides with
  // trade 4 (also buy 63,800, but capital ₹22,007) from the same day.
  if (
    !existing.some(
      (r) =>
        r.tradeDate === "2026-11-26" &&
        r.strategy === "Bull call spread" &&
        r.lotSize === 70 &&
        r.buyStrike === 63800 &&
        r.capital === 21774.32,
    )
  ) {
    inserts.push({
      tradeDate: "2026-11-26",
      status: "open",
      strategy: "Bull call spread",
      optionType: "CE",
      spreadKind: "debit",
      pot: "b",
      netDebitPts: 239.05,
      netDebitRs: 16733.5,
      stopPnl: -1524.2,
      expiry: "2026-12-01T15:30:00+05:30",
      lotSize: 70,
      capital: 21774.32,
      costs: 240,
      sellStrike: 64400,
      sellEntry: 190.22,
      buyStrike: 63800,
      buyEntry: 429.27,
      netCreditPts: -239.05, // signed convention: negative = net debit paid
      netCreditRs: -16733.5,
      entrySpot: 63782,
      maxProfit: 25026.4,
      maxLoss: 16973.6,
      breakeven: 64039.05,
      targetPnl: 2177.43,
      stopSpread: 220.71, // spread value at which P&L = −₹1,524.20
      enteredAt: "2026-11-26T11:28:00+05:30",
      exitSpot: null,
      sellExit: null,
      buyExit: null,
      exitReason: null,
      finalPnl: null,
      finalPnlPct: null,
      capitalAfter: null,
      settledAt: null,
    });
  }

  // Ninth trade: DIAGONAL CALL SPREAD in a NEW Pot D (fresh ₹20,000), placed
  // after research on top-firm F&O strategies (multi-leg defined-risk, buy
  // premium while IV is low). The legs have DIFFERENT expiries: BUY 1 lot (35)
  // 63,800 CE expiring 8 Dec 2026 @ ₹688.37 / SELL 1 lot (35) 64,400 CE
  // expiring 1 Dec 2026 @ ₹190.07 (modelled); net debit 498.30 pts = ₹17,440,
  // costs ₹240, max loss ₹17,680 (= debit + costs, as supplied).
  // Valuation: value = Call(63800, T to 8 Dec) − Call(64400, T to 1 Dec), each
  // leg priced with its own time-to-expiry (see computeValuation);
  // P&L = (value − 498.30) × 35 − 240.
  // stopSpread 465.16 = position value at which P&L = −₹1,400; target value
  // 562.30 pts = P&L +₹2,000.
  // Derived risk figures (this artifact's own BS model, IV 13.5% / r 6.5%,
  // evaluated at the short leg's 1 Dec expiry when the bought leg still has
  // 7 days left — the standard way to quote a diagonal): max profit ₹13,554
  // (position value peaks at 892.42 pts at spot 64,400, the short strike);
  // breakeven 63,779 (lower expiry breakeven, value 505.16 pts there).
  // Entry cross-check: the same model at entry spot 63,782 / 11:45 IST prices
  // the legs at 688.10 / 189.79 vs the supplied 688.37 / 190.07.
  if (!have("2026-11-26", "Diagonal call spread")) {
    inserts.push({
      tradeDate: "2026-11-26",
      status: "open",
      strategy: "Diagonal call spread",
      optionType: "CE",
      spreadKind: "debit",
      pot: "d",
      netDebitPts: 498.3,
      netDebitRs: 17440,
      stopPnl: -1400,
      expiry: "2026-12-08T15:30:00+05:30", // buy leg expiry
      sellExpiry: "2026-12-01T15:30:00+05:30", // sell leg expiry
      lotSize: 35,
      capital: 20000,
      costs: 240,
      sellStrike: 64400,
      sellEntry: 190.07,
      buyStrike: 63800,
      buyEntry: 688.37,
      netCreditPts: -498.3, // signed convention: negative = net debit paid
      netCreditRs: -17440,
      entrySpot: 63782,
      maxProfit: 13554,
      maxLoss: 17680,
      breakeven: 63779,
      targetPnl: 2000,
      stopSpread: 465.16, // position value at which P&L = −₹1,400
      enteredAt: "2026-11-26T11:45:00+05:30",
      exitSpot: null,
      sellExit: null,
      buyExit: null,
      exitReason: null,
      finalPnl: null,
      finalPnlPct: null,
      capitalAfter: null,
      settledAt: null,
    });
  }

  // Tenth trade: IRON CONDOR in research-programme Pot E (fresh ₹25,000 of the
  // ₹1,00,000 institutional F&O research programme, Pots E–H — separate from
  // Pots A–D). Underlying NIFTY, 1 lot = 65 (current NSE lot size). Entered
  // 26 Nov 2026 ~11:56 IST at NIFTY 25,931.45, India VIX ~17.39. Four modelled
  // legs, all expiring 1 Dec 2026: SELL 26,600 CE @ ₹31.10 / BUY 26,900 CE @
  // ₹9.21 / SELL 25,300 PE @ ₹27.37 / BUY 24,950 PE @ ₹5.60. Net credit
  // 43.66 pts = ₹2,838 (43.66 × 65), costs ₹480. Max profit ₹2,838; max loss
  // ₹19,912 (put wing 350 pts × 65 − credit); breakevens 25,256 / 26,644.
  // Stop-loss P&L −₹4,257 stored as stopPnl; stopSpread 101.8 = cost-to-close
  // at which P&L = −₹4,257. NO profit target — holds to expiry (targetPnl 0 is
  // a sentinel; the UI shows "no target"). Valuation: cost-to-close =
  // [Call(26600) − Call(26900)] + [Put(25300) − Put(24950)] via Black-Scholes
  // (r 6.5%, sigma = live India VIX / 100, live NIFTY spot);
  // P&L = (43.66 − costToClose) × 65 − 480. sellStrike/buyStrike hold the CALL
  // wing; leg3/leg4 hold the PUT wing (sell/buy). Monitor
  // `research-pot-e-condor-monitor` settles it via settleTrade with tradeId.
  if (!have("2026-11-26", "Iron condor")) {
    inserts.push({
      tradeDate: "2026-11-26",
      status: "open",
      strategy: "Iron condor",
      optionType: "CE",
      spreadKind: "condor",
      pot: "e",
      underlying: "NIFTY",
      leg3Strike: 25300,
      leg3Entry: 27.37,
      leg3Type: "PE",
      leg3Side: "sell",
      leg4Strike: 24950,
      leg4Entry: 5.6,
      leg4Type: "PE",
      leg4Side: "buy",
      breakeven2: 26644,
      netDebitPts: null,
      netDebitRs: null,
      stopPnl: -4257,
      expiry: "2026-12-01T15:30:00+05:30",
      lotSize: 65,
      capital: 25000,
      costs: 480,
      sellStrike: 26600,
      sellEntry: 31.1,
      buyStrike: 26900,
      buyEntry: 9.21,
      netCreditPts: 43.66,
      netCreditRs: 2838,
      entrySpot: 25931.45,
      maxProfit: 2838,
      maxLoss: 19912,
      breakeven: 25256,
      targetPnl: 0, // sentinel: no profit target — holds to expiry
      stopSpread: 101.8, // cost-to-close at which P&L = −₹4,257
      enteredAt: "2026-11-26T11:56:00+05:30",
      exitSpot: null,
      sellExit: null,
      buyExit: null,
      exitReason: null,
      finalPnl: null,
      finalPnlPct: null,
      capitalAfter: null,
      settledAt: null,
    });
  }

  // Eleventh trade: CALENDAR SPREAD in research-programme Pot G (fresh
  // ₹25,000, same programme). Underlying NIFTY, 1 lot = 65. Entered 26 Nov
  // 2026 ~11:56 IST at NIFTY 25,931.45. Same strike, two expiries (modelled):
  // SELL 25,950 CE expiring 1 Dec 2026 @ ₹216.12 / BUY 25,950 CE expiring
  // 8 Dec 2026 @ ₹346.84. Net debit 130.72 pts = ₹8,497 (130.72 × 65), costs
  // ₹240. Max loss ₹8,497 (= debit; the stored max_profit 0 is a sentinel —
  // a calendar's max profit depends on IV at the near expiry, so the API
  // exposes null and the UI shows "—"). Stop-loss P&L −₹4,248 stored as
  // stopPnl; stopSpread 69.06 = position value at which P&L = −₹4,248.
  // Breakeven stored as the strike 25,950 (a calendar's true breakeven shifts
  // with IV; the UI does not present it as exact). Valuation: value =
  // Call(25950, T to 8 Dec) − Call(25950, T to 1 Dec) via Black-Scholes
  // (r 6.5%, sigma = live India VIX / 100, live NIFTY spot);
  // P&L = (value − 130.72) × 65 − 240. `expiry` = buy leg (8 Dec),
  // `sellExpiry` = sell leg (1 Dec). Monitor `research-pot-g-calendar-monitor`
  // settles it via settleTrade with tradeId.
  if (!have("2026-11-26", "Calendar spread")) {
    inserts.push({
      tradeDate: "2026-11-26",
      status: "open",
      strategy: "Calendar spread",
      optionType: "CE",
      spreadKind: "calendar",
      pot: "g",
      underlying: "NIFTY",
      netDebitPts: 130.72,
      netDebitRs: 8497,
      stopPnl: -4248,
      expiry: "2026-12-08T15:30:00+05:30", // buy leg expiry
      sellExpiry: "2026-12-01T15:30:00+05:30", // sell leg expiry
      lotSize: 65,
      capital: 25000,
      costs: 240,
      sellStrike: 25950,
      sellEntry: 216.12,
      buyStrike: 25950,
      buyEntry: 346.84,
      netCreditPts: -130.72, // signed convention: negative = net debit paid
      netCreditRs: -8497,
      entrySpot: 25931.45,
      maxProfit: 0, // sentinel: not fixed — API exposes null, UI shows "—"
      maxLoss: 8497,
      breakeven: 25950,
      targetPnl: 0, // sentinel: no fixed target — exits at the 1 Dec near expiry / stop
      stopSpread: 69.06, // position value at which P&L = −₹4,248
      enteredAt: "2026-11-26T11:56:00+05:30",
      exitSpot: null,
      sellExit: null,
      buyExit: null,
      exitReason: null,
      finalPnl: null,
      finalPnlPct: null,
      capitalAfter: null,
      settledAt: null,
    });
  }

  // ── Live Deployment — ₹1,00,000 · 26 Nov 2026 ──────────────────────────
  // ₹1,00,000 split equally across the 21 strategies whose signal fired on
  // 26 Nov 2026 = ₹4,761.90 per sleeve. Six options trades and four
  // futures-proxy positions entered ~12:51 IST at NIFTY 25,903.05 (India VIX
  // ~17.36, 78.6th percentile); the other 11 sleeves are armed cash pots
  // (POT_START only, no trades). All NIFTY, lot 65, valued exactly like the
  // research programme (BS at live India VIX) except the futures proxies,
  // whose P&L = (NIFTY − 25,903.05) × 65 − ₹240 estimated charges. Deduped
  // on pot so each sleeve seeds exactly once.
  const havePot = (pot: string) => existing.some((r) => r.pot === pot);
  const deployBase = {
    tradeDate: "2026-11-26",
    status: "open" as const,
    underlying: "NIFTY",
    lotSize: 65,
    capital: 4761.9,
    entrySpot: 25903.05,
    enteredAt: "2026-11-26T12:51:00+05:30",
    exitSpot: null,
    sellExit: null,
    buyExit: null,
    exitReason: null,
    finalPnl: null,
    finalPnlPct: null,
    capitalAfter: null,
    settledAt: null,
  };

  // Sleeve D18 — IRON CONDOR. SELL 26,550 CE @ ₹32.98 / BUY 27,050 CE @ ₹3.87
  // / SELL 25,250 PE @ ₹24.54 / BUY 24,750 PE @ ₹2.13 (modelled, expiry 1 Dec
  // 2026). Net credit 51.52 pts = ₹3,349, costs ₹480. Max profit ₹2,869; max
  // loss ₹29,631 (500-pt wings); breakevens 25,198 / 26,602. Stop-loss
  // −₹5,024 = 1.5× credit; stopSpread 121.42 = cost-to-close at that P&L.
  // No profit target (targetPnl 0 sentinel) — held to expiry unless stopped.
  if (!havePot("d18")) {
    inserts.push({
      ...deployBase,
      strategy: "Iron Condor",
      optionType: "CE",
      spreadKind: "condor",
      pot: "d18",
      leg3Strike: 25250,
      leg3Entry: 24.54,
      leg3Type: "PE",
      leg3Side: "sell",
      leg4Strike: 24750,
      leg4Entry: 2.13,
      leg4Type: "PE",
      leg4Side: "buy",
      breakeven2: 26602,
      netDebitPts: null,
      netDebitRs: null,
      stopPnl: -5024,
      expiry: "2026-12-01T15:30:00+05:30",
      costs: 480,
      sellStrike: 26550,
      sellEntry: 32.98,
      buyStrike: 27050,
      buyEntry: 3.87,
      netCreditPts: 51.52,
      netCreditRs: 3349,
      maxProfit: 2869,
      maxLoss: 29631,
      breakeven: 25198,
      targetPnl: 0,
      stopSpread: 121.42,
      note: "1-lot max loss is 6.2× the sleeve — stop rule applies",
    });
  }

  // Sleeve D30 — IV-RANK GATED IRON CONDOR. Identical legs, prices and
  // figures to D18 (a separate sleeve); its gate passed because India VIX
  // sat at its 78.6th percentile (≥ 50 required).
  if (!havePot("d30")) {
    inserts.push({
      ...deployBase,
      strategy: "IV-Rank Gated Iron Condor",
      optionType: "CE",
      spreadKind: "condor",
      pot: "d30",
      leg3Strike: 25250,
      leg3Entry: 24.54,
      leg3Type: "PE",
      leg3Side: "sell",
      leg4Strike: 24750,
      leg4Entry: 2.13,
      leg4Type: "PE",
      leg4Side: "buy",
      breakeven2: 26602,
      netDebitPts: null,
      netDebitRs: null,
      stopPnl: -5024,
      expiry: "2026-12-01T15:30:00+05:30",
      costs: 480,
      sellStrike: 26550,
      sellEntry: 32.98,
      buyStrike: 27050,
      buyEntry: 3.87,
      netCreditPts: 51.52,
      netCreditRs: 3349,
      maxProfit: 2869,
      maxLoss: 29631,
      breakeven: 25198,
      targetPnl: 0,
      stopSpread: 121.42,
      note: "Entered: VIX at 78.6th percentile ≥ 50",
    });
  }

  // Sleeve D20 — BULL CALL SPREAD. BUY 25,900 CE @ ₹225.70 / SELL 26,100 CE
  // @ ₹137.46 (modelled, expiry 1 Dec 2026). Net debit 88.24 pts = ₹5,736,
  // costs ₹240. Max profit ₹7,024; max loss ₹5,976; breakeven 25,988.
  // Stop-loss −₹3,442 = −60% of debit; stopSpread 38.98 = position value at
  // that P&L. No fixed target (targetPnl 0 sentinel).
  if (!havePot("d20")) {
    inserts.push({
      ...deployBase,
      strategy: "Bull Call Spread",
      optionType: "CE",
      spreadKind: "debit",
      pot: "d20",
      netDebitPts: 88.24,
      netDebitRs: 5736,
      stopPnl: -3442,
      expiry: "2026-12-01T15:30:00+05:30",
      costs: 240,
      sellStrike: 26100,
      sellEntry: 137.46,
      buyStrike: 25900,
      buyEntry: 225.7,
      netCreditPts: -88.24, // signed convention: negative = net debit paid
      netCreditRs: -5736,
      maxProfit: 7024,
      maxLoss: 5976,
      breakeven: 25988,
      targetPnl: 0,
      stopSpread: 38.98,
    });
  }

  // Sleeve D28 — OI + PRICE ACTION. Identical legs, prices and figures to
  // D20: yesterday's (25 Nov) NSE signal — NIFTY +1.85% with total OI
  // +26.42% — fired the strategy's bullish branch, which trades a bull call
  // spread.
  if (!havePot("d28")) {
    inserts.push({
      ...deployBase,
      strategy: "OI + Price Action",
      optionType: "CE",
      spreadKind: "debit",
      pot: "d28",
      netDebitPts: 88.24,
      netDebitRs: 5736,
      stopPnl: -3442,
      expiry: "2026-12-01T15:30:00+05:30",
      costs: 240,
      sellStrike: 26100,
      sellEntry: 137.46,
      buyStrike: 25900,
      buyEntry: 225.7,
      netCreditPts: -88.24, // signed convention: negative = net debit paid
      netCreditRs: -5736,
      maxProfit: 7024,
      maxLoss: 5976,
      breakeven: 25988,
      targetPnl: 0,
      stopSpread: 38.98,
      note: "25 Nov: NIFTY +1.85%, total OI +26.42% → bullish branch",
    });
  }

  // Sleeve D19 — IRON BUTTERFLY. SELL 25,900 CE @ ₹225.70 / BUY 26,950 CE @
  // ₹6.24 / SELL 25,900 PE @ ₹199.09 / BUY 24,850 PE @ ₹3.71 (modelled,
  // expiry 1 Dec 2026). Net credit 414.85 pts = ₹26,965, costs ₹480. Max
  // profit ₹26,485; max loss ₹41,765 (1,050-pt wings); breakevens 25,485 /
  // 26,315. Stop-loss −₹40,448 = 1.5× credit; stopSpread 1029.74 =
  // cost-to-close at that P&L. Valued with the condor branch (same 4-leg
  // cost-to-close formula; sellStrike/buyStrike hold the call wing).
  if (!havePot("d19")) {
    inserts.push({
      ...deployBase,
      strategy: "Iron Butterfly",
      optionType: "CE",
      spreadKind: "condor",
      pot: "d19",
      leg3Strike: 25900,
      leg3Entry: 199.09,
      leg3Type: "PE",
      leg3Side: "sell",
      leg4Strike: 24850,
      leg4Entry: 3.71,
      leg4Type: "PE",
      leg4Side: "buy",
      breakeven2: 26315,
      netDebitPts: null,
      netDebitRs: null,
      stopPnl: -40448,
      expiry: "2026-12-01T15:30:00+05:30",
      costs: 480,
      sellStrike: 25900,
      sellEntry: 225.7,
      buyStrike: 26950,
      buyEntry: 6.24,
      netCreditPts: 414.85,
      netCreditRs: 26965,
      maxProfit: 26485,
      maxLoss: 41765,
      breakeven: 25485,
      targetPnl: 0,
      stopSpread: 1029.74,
      note: "1-lot max loss is 8.8× the sleeve — stop rule applies",
    });
  }

  // Sleeve D24 — CALENDAR SPREAD. SELL 25,900 CE expiring 1 Dec 2026 @
  // ₹225.70 / BUY 25,900 CE expiring 8 Dec 2026 @ ₹356.63 (modelled). Net
  // debit 130.93 pts = ₹8,510, costs ₹240, max loss ₹8,751 as supplied. NO
  // stop — held to the 1 Dec settlement like Pot G (stopPnl stores
  // −maxLoss as a floor sentinel; the UI presents "no stop"). Max profit
  // not fixed (calendar sentinel 0 → API null). Breakeven stores the strike.
  if (!havePot("d24")) {
    inserts.push({
      ...deployBase,
      strategy: "Calendar Spread",
      optionType: "CE",
      spreadKind: "calendar",
      pot: "d24",
      netDebitPts: 130.93,
      netDebitRs: 8510,
      stopPnl: -8751,
      expiry: "2026-12-08T15:30:00+05:30", // buy leg expiry
      sellExpiry: "2026-12-01T15:30:00+05:30", // sell leg expiry
      costs: 240,
      sellStrike: 25900,
      sellEntry: 225.7,
      buyStrike: 25900,
      buyEntry: 356.63,
      netCreditPts: -130.93, // signed convention: negative = net debit paid
      netCreditRs: -8510,
      maxProfit: 0, // sentinel: not fixed — API exposes null, UI shows "—"
      maxLoss: 8751,
      breakeven: 25900,
      targetPnl: 0,
      stopSpread: 0, // no stop level — held to 1 Dec settlement
      note: "No stop — held to 1 Dec settlement",
    });
  }

  // Sleeves D5 / D7 / D4 / D8 — FUTURES-PROXY positions. No option legs: a
  // long points position on NIFTY from the 25,903.05 entry, 65 points-value,
  // ₹240 flat estimated charges (stored `costs`). The strike/premium columns
  // hold inert zeros (never displayed); maxProfit 0 and maxLoss 0 are
  // sentinels the UI renders as "Uncapped". Each carries its own exit rule.
  const futuresProxies: Array<{ pot: string; strategy: string; exitRule: string }> = [
    { pot: "d5", strategy: "EMA Crossover", exitRule: "Exit when EMA 9 crosses below EMA 21 (daily close)" },
    { pot: "d7", strategy: "MACD Momentum", exitRule: "Exit when MACD crosses below its signal line (daily close)" },
    { pot: "d4", strategy: "Supertrend Momentum", exitRule: "Exit when Supertrend direction flips down (daily close)" },
    { pot: "d8", strategy: "Previous Day High Breakout", exitRule: "Exit at the next session's close (Fri 27 Nov) per the backtested rule" },
  ];
  for (const fp of futuresProxies) {
    if (!havePot(fp.pot)) {
      inserts.push({
        ...deployBase,
        strategy: fp.strategy,
        optionType: "CE",
        spreadKind: "futuresproxy",
        pot: fp.pot,
        netDebitPts: null,
        netDebitRs: null,
        stopPnl: null,
        expiry: "2026-12-01T15:30:00+05:30", // inert — futures proxies have no option expiry
        costs: 240,
        sellStrike: 0,
        sellEntry: 0,
        buyStrike: 0,
        buyEntry: 0,
        netCreditPts: 0,
        netCreditRs: 0,
        maxProfit: 0, // sentinel: uncapped — UI renders "Uncapped"
        maxLoss: 0, // sentinel: uncapped — UI renders "Uncapped"
        breakeven: 25903.05, // P&L is zero at the entry spot, before charges
        targetPnl: 0,
        stopSpread: 0,
        exitRule: fp.exitRule,
      });
    }
  }

  if (inserts.length > 0) {
    await db.insert(schema.trades).values(inserts);
  }
}

// ---- Shared response shapes ----
const tradeShape = z.object({
  id: z.number(),
  tradeDate: z.string(),
  status: z.string(),
  strategy: z.string(),
  optionType: z.string(),
  spreadKind: z.string(),
  pot: z.string(),
  underlying: z.string(),
  leg3Strike: z.number().nullable(),
  leg3Entry: z.number().nullable(),
  leg3Type: z.string().nullable(),
  leg3Side: z.string().nullable(),
  leg4Strike: z.number().nullable(),
  leg4Entry: z.number().nullable(),
  leg4Type: z.string().nullable(),
  leg4Side: z.string().nullable(),
  breakeven2: z.number().nullable(),
  expiry: z.string(),
  sellExpiry: z.string().nullable(),
  exitRule: z.string().nullable(),
  note: z.string().nullable(),
  lotSize: z.number(),
  capital: z.number(),
  costs: z.number(),
  sellStrike: z.number(),
  sellEntry: z.number(),
  buyStrike: z.number(),
  buyEntry: z.number(),
  netCreditPts: z.number(),
  netCreditRs: z.number(),
  netDebitPts: z.number().nullable(),
  netDebitRs: z.number().nullable(),
  buyQty: z.number().nullable(),
  entrySpot: z.number().nullable(),
  maxProfit: z.number().nullable(),
  maxLoss: z.number(),
  breakeven: z.number(),
  targetPnl: z.number(),
  stopSpread: z.number(),
  stopPnl: z.number(),
  enteredAt: z.string(),
  exitSpot: z.number().nullable(),
  sellExit: z.number().nullable(),
  buyExit: z.number().nullable(),
  exitReason: z.string().nullable(),
  finalPnl: z.number().nullable(),
  finalPnlPct: z.number().nullable(),
  capitalAfter: z.number().nullable(),
  settledAt: z.string().nullable(),
});

const chargesShape = z.object({
  brokerage: z.number(),
  stt: z.number(),
  exchange: z.number(),
  sebi: z.number(),
  stampDuty: z.number(),
  gst: z.number(),
  total: z.number(),
});

const snapshotShape = z.object({
  spot: z.number(),
  prevClose: z.number().nullable(),
  dayHigh: z.number().nullable(),
  dayLow: z.number().nullable(),
  quoteTime: z.number(),
  fetchedAt: z.number(),
  sellCurrent: z.number(),
  buyCurrent: z.number(),
  leg3Current: z.number().nullable(),
  leg4Current: z.number().nullable(),
  vix: z.number().nullable(),
  // Itemised Zerodha-style charges for this valuation; null on snapshots
  // stored before the charges model existed.
  charges: chargesShape.nullable(),
  spreadValue: z.number(),
  netPnl: z.number(),
  netPnlPct: z.number(),
  isSettlementEstimate: z.boolean(),
  feedError: z.string().nullable(),
});

type SnapshotOut = z.infer<typeof snapshotShape>;

const indexQuoteShape = z.object({
  key: z.string(),
  name: z.string(),
  spot: z.number(),
  prevClose: z.number().nullable(),
  quoteTime: z.number(),
  fetchedAt: z.number(),
});

type IndexQuoteOut = z.infer<typeof indexQuoteShape>;

const capitalFlowShape = z.object({
  id: z.number(),
  direction: z.string(), // "deposit" | "withdraw"
  amount: z.number(),
  // "POOL" on a pot flow funded from / returned to the Main Pool; the pot id
  // on a POOL flow that distributed to / received a return from that pot;
  // null for a plain deposit into / withdrawal out of the app.
  counterparty: z.string().nullable(),
  createdAt: z.string(), // ISO timestamp
});

// Per-pot capital summary. currentValue = startingCapital + netFlows
// (deposits − withdrawals) + settledPnl + openPnl (live mark-to-model of the
// pot's open trades). availableCash = currentValue − lockedCapital (the
// capital of the pot's open trades) — the most that can be withdrawn.
// Capital flows never enter any P&L figure.
const potShape = z.object({
  pot: z.string(),
  startingCapital: z.number(),
  netFlows: z.number(),
  settledPnl: z.number(),
  openPnl: z.number(),
  currentValue: z.number(),
  lockedCapital: z.number(),
  availableCash: z.number(),
  flows: z.array(capitalFlowShape), // newest first
});

// Main Pool summary. The pool holds unallocated cash (freeCash) on top of
// every pot and sleeve: totalValue = allocated (Σ currentValue across all
// pots and Live Deployment sleeves) + freeCash. freeCash is the net of the
// pool's own flows (pot "POOL"): user deposits in, user withdrawals out,
// distributions to pots out, returns from pots in — so every pool operation
// keeps Total = Allocated + Free by construction. Pool flows never enter
// any P&L figure.
const poolShape = z.object({
  totalValue: z.number(),
  allocated: z.number(),
  freeCash: z.number(),
  flows: z.array(capitalFlowShape), // newest first
});

const dashboardResponse = z.object({
  positions: z.array(z.object({ trade: tradeShape, snapshot: snapshotShape.nullable() })),
  history: z.array(tradeShape),
  capitalStart: z.number(),
  capitalCurrent: z.number(),
  pots: z.array(potShape),
  pool: poolShape,
  // One entry per INDEX_DEFS entry, in the same fixed order; null when that
  // index's feed failed on the latest refresh (the UI shows "—", never a
  // stale or invented number).
  indices: z.array(indexQuoteShape.nullable()),
});

type Dashboard = z.infer<typeof dashboardResponse>;

function rowToTrade(r: TradeRow) {
  // Effective P&L at the stop-loss: stored explicitly for debit spreads;
  // derived from the stop spread level for credit spreads.
  const stopPnl =
    r.stopPnl ??
    (r.spreadKind === "debit"
      ? (r.stopSpread - (r.netDebitPts ?? 0)) * r.lotSize - r.costs
      : (r.netCreditPts - r.stopSpread) * r.lotSize - r.costs);
  return {
    id: r.id,
    tradeDate: r.tradeDate,
    status: r.status,
    strategy: r.strategy,
    optionType: r.optionType,
    spreadKind: r.spreadKind,
    pot: r.pot,
    underlying: r.underlying,
    leg3Strike: r.leg3Strike,
    leg3Entry: r.leg3Entry,
    leg3Type: r.leg3Type,
    leg3Side: r.leg3Side,
    leg4Strike: r.leg4Strike,
    leg4Entry: r.leg4Entry,
    leg4Type: r.leg4Type,
    leg4Side: r.leg4Side,
    breakeven2: r.breakeven2,
    expiry: r.expiry,
    sellExpiry: r.sellExpiry ?? null,
    exitRule: r.exitRule ?? null,
    note: r.note ?? null,
    lotSize: r.lotSize,
    capital: r.capital,
    costs: r.costs,
    sellStrike: r.sellStrike,
    sellEntry: r.sellEntry,
    buyStrike: r.buyStrike,
    buyEntry: r.buyEntry,
    netCreditPts: r.netCreditPts,
    netCreditRs: r.netCreditRs,
    netDebitPts: r.netDebitPts,
    netDebitRs: r.netDebitRs,
    buyQty: r.buyQty,
    entrySpot: r.entrySpot,
    // A calendar spread's max profit isn't fixed at entry (it depends on IV
    // when the near leg expires) — the stored 0 is a sentinel, exposed as null.
    maxProfit: r.spreadKind === "calendar" ? null : r.maxProfit,
    maxLoss: r.maxLoss,
    breakeven: r.breakeven,
    targetPnl: r.targetPnl,
    stopSpread: r.stopSpread,
    stopPnl,
    enteredAt: r.enteredAt,
    exitSpot: r.exitSpot,
    sellExit: r.sellExit,
    buyExit: r.buyExit,
    exitReason: r.exitReason,
    finalPnl: r.finalPnl,
    finalPnlPct: r.finalPnlPct,
    capitalAfter: r.capitalAfter,
    settledAt: r.settledAt,
  };
}

async function buildDashboard(
  ctx: Ctx,
  freshSnapshots?: Map<number, SnapshotOut>,
  freshIndices?: Map<string, IndexQuoteOut | null>,
): Promise<Dashboard> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.trades).orderBy(desc(schema.trades.id));
  const openRows = rows
    .filter((r) => r.status === "open")
    .sort((a, b) => a.id - b.id); // entry order: put spread first, call spread second
  const history = rows.filter((r) => r.status === "settled").map(rowToTrade);

  const positions: Dashboard["positions"] = [];
  for (const o of openRows) {
    let snapshot: SnapshotOut | null = freshSnapshots?.get(o.id) ?? null;
    if (!snapshot) {
      const snaps = await db
        .select()
        .from(schema.snapshots)
        .where(eq(schema.snapshots.tradeId, o.id))
        .orderBy(desc(schema.snapshots.id))
        .limit(1);
      const s = snaps[0];
      if (s) {
        snapshot = {
          spot: s.spot,
          prevClose: s.prevClose,
          dayHigh: s.dayHigh,
          dayLow: s.dayLow,
          quoteTime: s.quoteTime,
          fetchedAt: s.fetchedAt,
          sellCurrent: s.sellCurrent,
          buyCurrent: s.buyCurrent,
          leg3Current: s.leg3Current,
          leg4Current: s.leg4Current,
          vix: s.vix,
          charges:
            s.chargesTotal != null
              ? {
                  brokerage: s.chargesBrokerage ?? 0,
                  stt: s.chargesStt ?? 0,
                  exchange: s.chargesExchange ?? 0,
                  sebi: s.chargesSebi ?? 0,
                  stampDuty: s.chargesStamp ?? 0,
                  gst: s.chargesGst ?? 0,
                  total: s.chargesTotal,
                }
              : null,
          spreadValue: s.spreadValue,
          netPnl: s.netPnl,
          netPnlPct: s.netPnlPct,
          // The 26 Nov close square-off applies only to the intraday Bank Nifty
          // pots; research-programme NIFTY trades run to their 1 Dec expiry.
          isSettlementEstimate: o.underlying === "NIFTY" ? false : Date.now() > CLOSE_26NOV_MS,
          feedError: null,
        };
      }
    }
    positions.push({ trade: rowToTrade(o), snapshot });
  }

  // Headline capital figures follow the original pot ("a") chain.
  const potA = rows.filter((r) => r.pot === "a").sort((a, b) => a.id - b.id);
  const capitalStart = potA[0]?.capital ?? 20000;
  const openA = potA.find((r) => r.status === "open");
  const settledA = potA.filter((r) => r.status === "settled");
  const lastSettledA = settledA[settledA.length - 1];
  const capitalCurrent = openA ? openA.capital : (lastSettledA?.capitalAfter ?? capitalStart);

  // Index strip: fresh quotes from this refresh when given (null = that
  // feed just failed → the UI shows "—"); otherwise the latest stored quotes.
  let indices: Array<IndexQuoteOut | null>;
  if (freshIndices) {
    indices = INDEX_DEFS.map((d) => freshIndices.get(d.key) ?? null);
  } else {
    const stored = await db.select().from(schema.indexQuotes);
    indices = INDEX_DEFS.map((d) => {
      const row = stored.find((r) => r.key === d.key);
      return row
        ? { key: row.key, name: row.name, spot: row.spot, prevClose: row.prevClose, quoteTime: row.quoteTime, fetchedAt: row.fetchedAt }
        : null;
    });
  }

  // Per-pot capital summaries (Pots A–H plus any pot that has trades or
  // flows). A pot's value = its starting capital + net capital flows +
  // settled trade P&L + the live P&L of its open positions; the capital of
  // its open trades is locked, the rest is available cash.
  const flowRows = await db.select().from(schema.capitalFlows).orderBy(desc(schema.capitalFlows.id));
  const potIds = [...new Set([...Object.keys(POT_START), ...rows.map((r) => r.pot), ...flowRows.map((f) => f.pot)])]
    .filter((p) => p !== "POOL") // the Main Pool is summarised separately below, never as a pot
    .sort();
  const pots: Dashboard["pots"] = potIds.map((pot) => {
    const potTrades = rows.filter((r) => r.pot === pot).sort((a, b) => a.id - b.id);
    const startingCapital = potTrades[0] ? potTrades[0].capital : (POT_START[pot] ?? 0);
    const settledPnl = potTrades
      .filter((r) => r.status === "settled")
      .reduce((s, r) => s + (r.finalPnl ?? 0), 0);
    const potPositions = positions.filter((p) => p.trade.pot === pot);
    const openPnl = potPositions.reduce((s, p) => s + (p.snapshot?.netPnl ?? 0), 0);
    const lockedCapital = potPositions.reduce((s, p) => s + p.trade.capital, 0);
    const potFlows = flowRows.filter((f) => f.pot === pot);
    const netFlows = potFlows.reduce((s, f) => s + (f.direction === "deposit" ? f.amount : -f.amount), 0);
    const currentValue = startingCapital + netFlows + settledPnl + openPnl;
    return {
      pot,
      startingCapital,
      netFlows,
      settledPnl,
      openPnl,
      currentValue,
      lockedCapital,
      // Floored at 0: when an open position is losing, currentValue can dip
      // below the capital locked in it — free cash is never negative. The
      // withdrawal / return-to-pool validations read this same figure.
      availableCash: Math.max(currentValue - lockedCapital, 0),
      flows: potFlows.map((f) => ({ id: f.id, direction: f.direction, amount: f.amount, counterparty: f.counterparty ?? null, createdAt: f.createdAt })),
    };
  });

  // Main Pool: allocated = the total value of every pot and sleeve; free
  // cash = the net of the pool's own flows (starts at ₹0 — everything is
  // allocated until the user adds capital to the pool or a pot returns
  // cash). totalValue = allocated + freeCash, by construction.
  const poolFlowRows = flowRows.filter((f) => f.pot === "POOL");
  const poolFreeCash = poolFlowRows.reduce((s, f) => s + (f.direction === "deposit" ? f.amount : -f.amount), 0);
  const allocated = pots.reduce((s, p) => s + p.currentValue, 0);
  const pool: Dashboard["pool"] = {
    totalValue: allocated + poolFreeCash,
    allocated,
    freeCash: poolFreeCash,
    flows: poolFlowRows.map((f) => ({ id: f.id, direction: f.direction, amount: f.amount, counterparty: f.counterparty ?? null, createdAt: f.createdAt })),
  };

  return { positions, history, capitalStart, capitalCurrent, indices, pots, pool };
}

export const Actions = {
  getDashboard: defineAction({
    description: "Returns all paper trades (every open position with its latest stored valuation snapshot, plus settled history) and the latest stored index quotes (Bank Nifty, Nifty 50, Sensex) for the ticker strip. Does not fetch live prices; call refreshValuation for fresh values.",
    request: z.object({}),
    response: dashboardResponse,
    async handler(ctx): Promise<Dashboard> {
      await ensureSeeded(ctx);
      return buildDashboard(ctx);
    },
  }),

  refreshValuation: defineAction({
    description: "Synchronously fetches the latest index levels from Yahoo Finance — Bank Nifty (^NSEBANK) for Pots A–D, plus NIFTY (^NSEI) and India VIX (^INDIAVIX) for the research-programme Pots E–H and the Live Deployment sleeves, and Sensex (^BSESN) for the index ticker strip — recomputes every open position's Black-Scholes mark-to-model P&L (Bank Nifty trades: IV 13.5%, r 6.5%; NIFTY trades: sigma = live India VIX, r 6.5%; futures-proxy sleeves: (NIFTY − entry spot) × 65 − ₹240 estimated charges) net of itemised Zerodha-style charges computed from each trade's entry premiums and current modelled exit values (brokerage ₹20/order, STT 0.15% on sell-side premium, NSE exchange 0.03553%, SEBI 0.0001%, stamp duty 0.003% on buy-side premium, GST 18% on brokerage+exchange+SEBI), stores a snapshot per open trade (including the charges breakdown) and the latest quote per index, and returns the full dashboard with fresh values for all open positions and the three strip indices (an index whose feed failed comes back null so the UI shows '—').",
    request: z.object({}),
    response: dashboardResponse,
    async handler(ctx): Promise<Dashboard> {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.trades).orderBy(desc(schema.trades.id));
      const openRows = rows.filter((r) => r.status === "open");

      const nowMs = Date.now();
      const fresh = new Map<number, SnapshotOut>();
      const feedErrors = new Map<string, string>(); // underlying -> error message

      // Index ticker strip: fetch all three index quotes up front — the
      // Bank Nifty and NIFTY quotes are reused for the valuations below, and
      // Sensex (^BSESN) is fetched for the strip only. Each feed is
      // independent: a failure leaves that strip entry null (UI shows "—")
      // and never blocks the others. Successful quotes are stored so
      // getDashboard can show the latest known levels without fetching.
      const freshIndices = new Map<string, IndexQuoteOut | null>();
      const noteIndex = async (key: string, name: string, q: YahooQuote) => {
        await db
          .insert(schema.indexQuotes)
          .values({ key, name, spot: q.spot, prevClose: q.prevClose, quoteTime: q.quoteTime, fetchedAt: nowMs })
          .onConflictDoUpdate({
            target: schema.indexQuotes.key,
            set: { name, spot: q.spot, prevClose: q.prevClose, quoteTime: q.quoteTime, fetchedAt: nowMs },
          });
        freshIndices.set(key, { key, name, spot: q.spot, prevClose: q.prevClose, quoteTime: q.quoteTime, fetchedAt: nowMs });
      };

      let bankQuote: YahooQuote | null = null;
      try {
        bankQuote = await fetchBankNifty();
        await noteIndex("BANKNIFTY", "Bank Nifty", bankQuote);
      } catch (e) {
        feedErrors.set("BANKNIFTY", e instanceof Error ? e.message : String(e));
        freshIndices.set("BANKNIFTY", null);
      }

      let niftyQuote: YahooQuote | null = null;
      try {
        niftyQuote = await fetchNifty();
        await noteIndex("NIFTY", "Nifty 50", niftyQuote);
      } catch (e) {
        feedErrors.set("NIFTY", e instanceof Error ? e.message : String(e));
        freshIndices.set("NIFTY", null);
      }

      try {
        const sensexQuote = await fetchSensex();
        await noteIndex("SENSEX", "Sensex", sensexQuote);
      } catch {
        freshIndices.set("SENSEX", null);
      }

      if (openRows.length === 0) return buildDashboard(ctx, undefined, freshIndices);

      const valueTrades = async (
        trades: TradeRow[],
        quote: YahooQuote,
        sigma: number,
        vix: number | null,
        isSettlementEstimate: boolean,
      ) => {
        for (const o of trades) {
          const v = computeValuation(quote.spot, nowMs, o, sigma);
          const netPnlPct = (v.netPnl / o.capital) * 100;
          await db.insert(schema.snapshots).values({
            tradeId: o.id,
            spot: quote.spot,
            prevClose: quote.prevClose,
            dayHigh: quote.dayHigh,
            dayLow: quote.dayLow,
            quoteTime: quote.quoteTime,
            fetchedAt: nowMs,
            sellCurrent: v.sellCurrent,
            buyCurrent: v.buyCurrent,
            leg3Current: v.leg3Current,
            leg4Current: v.leg4Current,
            vix,
            chargesBrokerage: v.charges.brokerage,
            chargesStt: v.charges.stt,
            chargesExchange: v.charges.exchange,
            chargesSebi: v.charges.sebi,
            chargesStamp: v.charges.stampDuty,
            chargesGst: v.charges.gst,
            chargesTotal: v.charges.total,
            spreadValue: v.spreadValue,
            netPnl: v.netPnl,
            netPnlPct,
          });
          fresh.set(o.id, {
            spot: quote.spot,
            prevClose: quote.prevClose,
            dayHigh: quote.dayHigh,
            dayLow: quote.dayLow,
            quoteTime: quote.quoteTime,
            fetchedAt: nowMs,
            sellCurrent: v.sellCurrent,
            buyCurrent: v.buyCurrent,
            leg3Current: v.leg3Current,
            leg4Current: v.leg4Current,
            vix,
            charges: v.charges,
            spreadValue: v.spreadValue,
            netPnl: v.netPnl,
            netPnlPct,
            isSettlementEstimate,
            feedError: null,
          });
        }
      };

      // Bank Nifty pots (A–D): valued from the strip's ^NSEBANK quote above,
      // fixed IV 13.5%. If that fetch failed, feedErrors already carries it
      // and the positions keep their last stored values.
      const bankTrades = openRows.filter((r) => r.underlying !== "NIFTY");
      if (bankTrades.length > 0 && bankQuote) {
        await valueTrades(bankTrades, bankQuote, SIGMA, null, nowMs > CLOSE_26NOV_MS);
      }

      // Research-programme pots (E–H) and Live Deployment sleeves: the
      // strip's ^NSEI quote plus a live India VIX fetch for sigma.
      // Futures-proxy sleeves need only the NIFTY quote (their P&L is the
      // index move in points), so they are valued first and never blocked
      // by a VIX failure.
      const niftyTrades = openRows.filter((r) => r.underlying === "NIFTY");
      if (niftyTrades.length > 0 && niftyQuote) {
        const futuresTrades = niftyTrades.filter((r) => r.spreadKind === "futuresproxy");
        if (futuresTrades.length > 0) {
          await valueTrades(futuresTrades, niftyQuote, SIGMA, null, false);
        }
        const niftyOptionTrades = niftyTrades.filter((r) => r.spreadKind !== "futuresproxy");
        if (niftyOptionTrades.length > 0) {
          try {
            const vixQuote = await fetchIndiaVix();
            await valueTrades(niftyOptionTrades, niftyQuote, vixQuote.spot / 100, vixQuote.spot, false);
          } catch (e) {
            feedErrors.set("NIFTY", e instanceof Error ? e.message : String(e));
          }
        }
      }

      if (fresh.size > 0) ctx.invalidateQueries();
      const dash = await buildDashboard(ctx, fresh, freshIndices);
      if (feedErrors.size === 0) return dash;
      // Honest partial failure: positions on a failed feed keep their last
      // stored values with the error attached.
      const tradeById = new Map(rows.map((r) => [r.id, r]));
      return {
        ...dash,
        positions: dash.positions.map((p) => {
          const err = feedErrors.get(tradeById.get(p.trade.id)?.underlying ?? "");
          return err && p.snapshot ? { ...p, snapshot: { ...p.snapshot, feedError: err } } : p;
        }),
      };
    },
  }),

  adjustCapital: defineAction({
    description: "Adds or withdraws paper capital for one pot (Pots A–H and the Live Deployment sleeves D1–D30). A deposit of any positive amount is recorded as a dated capital flow; a withdrawal is validated against the pot's available cash — its current value (starting capital + net flows + settled P&L + live open P&L) minus the capital locked in its open positions — and rejected with an error if it exceeds it. Capital flows never change any trade P&L figure. Returns the updated dashboard.",
    request: z.object({
      potId: z.string().min(1).max(3),
      amount: z.number().positive().max(10_000_000),
      direction: z.enum(["deposit", "withdraw"]),
    }),
    response: dashboardResponse,
    async handler(ctx, args): Promise<Dashboard> {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const dash = await buildDashboard(ctx);
      const pot = dash.pots.find((p) => p.pot === args.potId);
      if (!pot) throw new Error(`Unknown pot "${args.potId}".`);
      if (args.direction === "withdraw" && args.amount > pot.availableCash) {
        const avail = Math.max(pot.availableCash, 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
        throw new Error(
          pot.lockedCapital > 0
            ? `You can withdraw at most ₹${avail} from Pot ${args.potId.toUpperCase()} — that is its available cash; the rest of the pot's value is locked in its open position.`
            : `You can withdraw at most ₹${avail} from Pot ${args.potId.toUpperCase()} — that is all the cash in the pot.`,
        );
      }
      await db.insert(schema.capitalFlows).values({
        pot: args.potId,
        direction: args.direction,
        amount: args.amount,
        createdAt: new Date().toISOString(),
      });
      ctx.invalidateQueries();
      return buildDashboard(ctx);
    },
  }),

  adjustPoolCapital: defineAction({
    description: "Adds or withdraws paper capital in the Main Pool at the top of the app. A deposit of any positive amount lands in the pool's free cash; a withdrawal is validated against the pool's free cash (money allocated to pots and sleeves, or locked in open positions, cannot be withdrawn) and rejected with an error naming the available amount. Recorded as a dated flow on the pool (pot \"POOL\"). Pool flows never change any trade P&L figure. Returns the updated dashboard.",
    request: z.object({
      amount: z.number().positive().max(10_000_000),
      direction: z.enum(["deposit", "withdraw"]),
    }),
    response: dashboardResponse,
    async handler(ctx, args): Promise<Dashboard> {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const dash = await buildDashboard(ctx);
      if (args.direction === "withdraw" && args.amount > dash.pool.freeCash) {
        const avail = Math.max(dash.pool.freeCash, 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
        throw new Error(
          `You can withdraw at most ₹${avail} from the Main Pool — that is its free cash; the rest of the pool's value is allocated across the pots and sleeves below.`,
        );
      }
      await db.insert(schema.capitalFlows).values({
        pot: "POOL",
        direction: args.direction,
        amount: args.amount,
        counterparty: null,
        createdAt: new Date().toISOString(),
      });
      ctx.invalidateQueries();
      return buildDashboard(ctx);
    },
  }),

  transferCapital: defineAction({
    description: "Moves paper capital between the Main Pool and one pot (Pots A–H and the Live Deployment sleeves D1–D30). Direction \"distribute\" moves money from the pool's free cash into the pot — capped at the pool's free cash, rejected with an error if the pool doesn't have enough. Direction \"return\" moves money from the pot's available cash (pot value minus capital locked in its open positions) back into the pool's free cash. Each transfer is recorded on BOTH sides: a flow on the pot (counterparty \"POOL\") and a flow on the pool (counterparty = the pot), so the pool invariant Total = Allocated + Free holds after every operation. Transfers never change any trade P&L figure. Returns the updated dashboard.",
    request: z.object({
      potId: z.string().min(1).max(3),
      amount: z.number().positive().max(10_000_000),
      direction: z.enum(["distribute", "return"]),
    }),
    response: dashboardResponse,
    async handler(ctx, args): Promise<Dashboard> {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const dash = await buildDashboard(ctx);
      const pot = dash.pots.find((p) => p.pot === args.potId);
      if (!pot) throw new Error(`Unknown pot "${args.potId}".`);
      const potLabel = `Pot ${args.potId.toUpperCase()}`;
      if (args.direction === "distribute" && args.amount > dash.pool.freeCash) {
        const avail = Math.max(dash.pool.freeCash, 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
        throw new Error(`Pool has only ₹${avail} free — add capital to the pool first.`);
      }
      if (args.direction === "return" && args.amount > pot.availableCash) {
        const avail = Math.max(pot.availableCash, 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
        throw new Error(
          pot.lockedCapital > 0
            ? `${potLabel} can return at most ₹${avail} to the pool — that is its available cash; the rest of the pot's value is locked in its open position.`
            : `${potLabel} can return at most ₹${avail} to the pool — that is all the cash in the pot.`,
        );
      }
      const now = new Date().toISOString();
      const potFlow = db.insert(schema.capitalFlows).values({
        pot: args.potId,
        direction: args.direction === "distribute" ? "deposit" : "withdraw",
        amount: args.amount,
        counterparty: "POOL",
        createdAt: now,
      });
      const poolFlow = db.insert(schema.capitalFlows).values({
        pot: "POOL",
        direction: args.direction === "distribute" ? "withdraw" : "deposit",
        amount: args.amount,
        counterparty: args.potId,
        createdAt: now,
      });
      // Both sides of the transfer land together, so the pool and the pot
      // can never disagree about a half-recorded move.
      await db.batch([potFlow, poolFlow]);
      ctx.invalidateQueries();
      return buildDashboard(ctx);
    },
  }),

  settleTrade: defineAction({
    description: "Records the final exit of one open paper trade (identified by tradeId when given, otherwise the open trade) — exit spot, both exit leg prices, final P&L, exit reason: target / stop-loss / close — and moves it to history as Settled. Called by the external monitor when a trade exits. Accepts an optional costs value: when the monitor passes it (the exact Zerodha-style charges computed from the actual exit premiums), it is stored as the trade's final costs; when omitted, the trade's stored costs are left as they are.",
    request: z.object({
      tradeId: z.number().int().positive().optional(),
      exitSpot: z.number(),
      sellExit: z.number(),
      buyExit: z.number(),
      finalPnl: z.number(),
      exitReason: z.enum(["target", "stop-loss", "close"]),
      costs: z.number().nonnegative().optional(),
    }),
    response: z.object({ ok: z.literal(true), tradeId: z.number(), capitalAfter: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; tradeId: number; capitalAfter: number }> {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.trades).orderBy(desc(schema.trades.id));
      const target = args.tradeId
        ? rows.find((r) => r.id === args.tradeId)
        : rows.find((r) => r.status === "open");
      if (!target) throw new Error("settleTrade: no matching trade found");
      if (target.status === "settled") throw new Error("settleTrade: trade is already settled");
      const capitalAfter = target.capital + args.finalPnl;
      const finalPnlPct = (args.finalPnl / target.capital) * 100;
      await db
        .update(schema.trades)
        .set({
          status: "settled",
          exitSpot: args.exitSpot,
          sellExit: args.sellExit,
          buyExit: args.buyExit,
          exitReason: args.exitReason,
          finalPnl: args.finalPnl,
          finalPnlPct,
          capitalAfter,
          settledAt: new Date().toISOString(),
          // Only when the monitor passes its exact settlement charges.
          ...(args.costs != null ? { costs: args.costs } : {}),
        })
        .where(eq(schema.trades.id, target.id));
      ctx.invalidateQueries();
      return { ok: true as const, tradeId: target.id, capitalAfter };
    },
  }),
} satisfies ActionsModule;
