import { Fragment, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type Dashboard = ApiResponse<typeof api, "getDashboard">;
type Trade = Dashboard["history"][number];
type Position = Dashboard["positions"][number];
type Snapshot = NonNullable<Position["snapshot"]>;
type IndexQuote = NonNullable<Dashboard["indices"][number]>;
type PotSummary = Dashboard["pots"][number];
type PoolSummary = Dashboard["pool"];

const inr = (n: number, digits = 0) =>
  `${n < 0 ? "−" : ""}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const signedInr = (n: number, digits = 0) => `${n >= 0 ? "+" : "−"}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const num = (n: number, digits = 2) => n.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const spotFmt = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function istTime(epochMs: number) {
  return new Date(epochMs).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true, day: "numeric", month: "short" }) + " IST";
}
function istQuote(epochSec: number) {
  return new Date(epochSec * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true, day: "numeric", month: "short" }) + " IST";
}
const fmtDay = (isoDate: string) =>
  new Date(`${isoDate}T00:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric" });
const fmtDayShort = (isoDate: string) =>
  new Date(`${isoDate}T00:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
const fmtExpiry = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric" });
const fmtExpiryShort = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const fmtEntered = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });

function IndexCell({ label, quote }: { label: string; quote: IndexQuote | null }) {
  const change = quote != null && quote.prevClose != null ? quote.spot - quote.prevClose : null;
  const pct = change != null && quote != null && quote.prevClose ? (change / quote.prevClose) * 100 : null;
  const up = (change ?? 0) >= 0;
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-bold tracking-wide text-[var(--dim)]">{label}</p>
      {quote ? (
        <>
          <p className="truncate text-lg font-extrabold tabular-nums tracking-tight sm:text-2xl">{spotFmt(quote.spot)}</p>
          <p className="text-[11px] tabular-nums" style={{ color: up ? "#0e7a3d" : "#c62f2f" }}>
            {change != null && pct != null ? (
              <>{up ? "▲" : "▼"} {Math.abs(change).toFixed(2)} ({up ? "+" : "−"}{Math.abs(pct).toFixed(2)}%)</>
            ) : (
              "—"
            )}
          </p>
          <p className="text-[10px] tabular-nums text-[var(--dim)]">{istQuote(quote.quoteTime)}</p>
        </>
      ) : (
        <>
          <p className="text-lg font-extrabold tabular-nums tracking-tight sm:text-2xl">—</p>
          <p className="text-[11px] text-[var(--dim)]">Feed unavailable</p>
        </>
      )}
    </div>
  );
}

function ChargesBreakdown({ snap }: { snap: Snapshot }) {
  const c = snap.charges;
  if (!c) return null;
  const rows: Array<[string, number]> = [
    ["Brokerage (₹20 × orders)", c.brokerage],
    ["STT (0.15% on sell-side premium)", c.stt],
    ["Exchange txn charges (NSE 0.03553%)", c.exchange],
    ["SEBI charges (₹10 / crore)", c.sebi],
    ["Stamp duty (0.003% on buy-side premium)", c.stampDuty],
    ["GST (18% on brokerage + exchange + SEBI)", c.gst],
  ];
  return (
    <div className="mt-4 rounded-xl border border-[var(--border)] px-3 py-2.5">
      <p className="text-xs font-bold text-[var(--text)]">Charges — Zerodha-style (est.)</p>
      <dl className="mt-1.5 space-y-1 text-xs tabular-nums">
        {rows.map(([label, v]) => (
          <div key={label} className="flex items-baseline justify-between gap-3">
            <dt className="text-[var(--dim)]">{label}</dt>
            <dd className="font-medium text-[var(--text)]">{inr(v, 2)}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-3 border-t border-[var(--border)] pt-1.5">
          <dt className="font-semibold text-[var(--text)]">Total charges</dt>
          <dd className="font-bold text-[var(--text)]">{inr(c.total, 2)}</dd>
        </div>
      </dl>
      <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--dim)]">
        Estimated round-trip charges at Zerodha / NSE / Govt of India rates on the modelled premiums — entry legs at entry premiums, exit legs at current modelled values. Already deducted from the P&L above; the exact figure is fixed at exit from the actual exit premiums.
      </p>
    </div>
  );
}

// Hero sub-line: live P&L is net of the itemised charges estimate when the
// snapshot carries one; older snapshots fall back to the stored flat costs.
const chargesNote = (snap: Snapshot, fallbackCosts: number) =>
  snap.charges ? `after ${inr(snap.charges.total, 2)} charges (est.)` : `after ${inr(fallbackCosts)} costs`;

function PnlGauge({ snap, trade, gaugeMax, maxLabel }: { snap: Snapshot; trade: Trade; gaugeMax?: number; maxLabel?: string }) {
  const min = trade.stopPnl;
  const max = gaugeMax ?? trade.maxProfit ?? 0;
  const pct = (v: number) => Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));
  const cur = pct(snap.netPnl);
  const zero = pct(0);
  const target = pct(trade.targetPnl);
  const positive = snap.netPnl >= 0;
  return (
    <div className="mt-5" aria-label="Progress between stop-loss and max profit">
      <div className="relative h-3 rounded-full bg-[var(--border)]">
        <div
          className="absolute inset-y-0 rounded-full"
          style={{
            left: `${Math.min(zero, cur)}%`,
            width: `${Math.abs(cur - zero)}%`,
            background: positive ? "#0e7a3d" : "#c62f2f",
          }}
        />
        <div className="absolute inset-y-[-4px] w-[2px] bg-[var(--text)]" style={{ left: `${zero}%` }} title="₹0" />
        <div className="absolute inset-y-[-4px] w-[3px] rounded bg-[#b7791f]" style={{ left: `${target}%` }} title="Target" />
        <div
          className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[var(--surface)] shadow"
          style={{ left: `${cur}%`, background: positive ? "#0e7a3d" : "#c62f2f" }}
        />
      </div>
      <div className="mt-2 flex justify-between text-[11px] font-medium text-[var(--dim)]">
        <span>Stop-loss {inr(trade.stopPnl)}</span>
        <span>₹0</span>
        <span className="text-[#b7791f]">Target {signedInr(trade.targetPnl)}</span>
        <span>{maxLabel ?? `Max ${signedInr(trade.maxProfit ?? 0)}`}</span>
      </div>
    </div>
  );
}

function LegRow({ label, strike, optionType, expiryLabel, entry, current, isSell, lotSize = 35, qty }: { label: string; strike: number; optionType: string; expiryLabel: string; entry: number; current?: number; isSell: boolean; lotSize?: number; qty?: number }) {
  const legQty = qty ?? lotSize;
  const lots = Math.max(1, Math.round(legQty / 35));
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <div>
        <p className="text-sm font-semibold text-[var(--text)]">
          <span className={isSell ? "text-[#c62f2f]" : "text-[#0e7a3d]"}>{label}</span>{" "}
          {strike.toLocaleString("en-IN")} {optionType}
        </p>
        <p className="text-xs text-[var(--dim)]">{lots} lot{lots > 1 ? "s" : ""} · {legQty} qty · Expiry {expiryLabel}</p>
      </div>
      <div className="text-right tabular-nums">
        <p className="text-xs text-[var(--dim)]">Entry <span className="font-medium text-[var(--text)]">₹{num(entry)}</span></p>
        {current != null && (
          <p className="text-xs text-[var(--dim)]">Now (modelled) <span className="font-semibold text-[var(--text)]">₹{num(current)}</span></p>
        )}
      </div>
    </div>
  );
}

function OpenPosition({ position }: { position: Position }) {
  const trade = position.trade;
  const snap = position.snapshot;
  const isDebit = trade.spreadKind === "debit";
  const isBackspread = trade.spreadKind === "backspread";
  const isDiagonal = trade.sellExpiry != null;
  const pnlPositive = (snap?.netPnl ?? 0) >= 0;
  const toTarget = snap ? trade.targetPnl - snap.netPnl : null;
  const toStopBuffer = snap ? snap.netPnl - trade.stopPnl : null;
  const targetPct = Math.round((trade.targetPnl / trade.capital) * 100);
  const buyQty = trade.buyQty ?? trade.lotSize;

  const buyExpiryLabel = fmtExpiry(trade.expiry);
  const sellExpiryLabel = fmtExpiry(trade.sellExpiry ?? trade.expiry);
  const legs = isBackspread
    ? [
        { label: "SELL", strike: trade.sellStrike, entry: trade.sellEntry, current: snap?.sellCurrent, isSell: true, qty: trade.lotSize, expiryLabel: sellExpiryLabel },
        { label: "BUY", strike: trade.buyStrike, entry: trade.buyEntry, current: snap?.buyCurrent, isSell: false, qty: buyQty, expiryLabel: buyExpiryLabel },
      ]
    : isDebit
      ? [
          { label: "BUY", strike: trade.buyStrike, entry: trade.buyEntry, current: snap?.buyCurrent, isSell: false, qty: trade.lotSize, expiryLabel: buyExpiryLabel },
          { label: "SELL", strike: trade.sellStrike, entry: trade.sellEntry, current: snap?.sellCurrent, isSell: true, qty: trade.lotSize, expiryLabel: sellExpiryLabel },
        ]
      : [
          { label: "SELL", strike: trade.sellStrike, entry: trade.sellEntry, current: snap?.sellCurrent, isSell: true, qty: trade.lotSize, expiryLabel: sellExpiryLabel },
          { label: "BUY", strike: trade.buyStrike, entry: trade.buyEntry, current: snap?.buyCurrent, isSell: false, qty: trade.lotSize, expiryLabel: buyExpiryLabel },
        ];

  return (
    <>
      {/* HERO: live P&L for this position */}
      <section aria-label={`Live profit and loss — ${trade.strategy}`} className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-base font-bold">{trade.strategy}</h2>
          <span className="rounded-full bg-[#0e7a3d]/15 px-2 py-0.5 text-[11px] font-bold text-[#0e7a3d]">● OPEN</span>
          {trade.pot === "b" && trade.lotSize >= 70 && (
            <span className="rounded-full bg-[#b7791f]/15 px-2 py-0.5 text-[11px] font-bold text-[#b7791f]">2 LOTS · POT B {inr(trade.capital)}</span>
          )}
          {trade.pot === "b" && trade.lotSize < 70 && (
            <span className="rounded-full bg-[#b7791f]/15 px-2 py-0.5 text-[11px] font-bold text-[#b7791f]">FRESH ₹20,000 POT</span>
          )}
          {trade.pot === "c" && (
            <span className="rounded-full bg-[#b7791f]/15 px-2 py-0.5 text-[11px] font-bold text-[#b7791f]">POT C · FRESH ₹20,000 · NEW STRATEGY</span>
          )}
          {trade.pot === "d" && (
            <span className="rounded-full bg-[#b7791f]/15 px-2 py-0.5 text-[11px] font-bold text-[#b7791f]">POT D · FRESH ₹20,000 · DIAGONAL</span>
          )}
        </div>

        {snap ? (
          <>
            <p className="mt-3 text-sm font-medium text-[var(--dim)]">
              Net P&L now {snap.isSettlementEstimate && <span className="font-semibold text-[#b7791f]">· settlement estimate (market closed)</span>}
            </p>
            <p className="mt-1 text-5xl font-extrabold tabular-nums tracking-tight" style={{ color: pnlPositive ? "#0e7a3d" : "#c62f2f" }}>
              {signedInr(snap.netPnl)}
            </p>
            <p className="mt-1 text-sm tabular-nums text-[var(--dim)]">
              {snap.netPnlPct >= 0 ? "+" : ""}{snap.netPnlPct.toFixed(2)}% of capital {inr(trade.capital)} · {chargesNote(snap, trade.costs)}
            </p>

            <div className="mt-4 grid grid-cols-3 gap-3">
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">Bank Nifty spot</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{spotFmt(snap.spot)}</p>
                {snap.prevClose != null && (
                  <p className="text-[11px] tabular-nums" style={{ color: snap.spot >= snap.prevClose ? "#0e7a3d" : "#c62f2f" }}>
                    {snap.spot >= snap.prevClose ? "▲" : "▼"} {Math.abs(snap.spot - snap.prevClose).toFixed(2)} today
                  </p>
                )}
              </div>
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">{isBackspread || isDiagonal ? "Position value now" : "Spread value now"}</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{num(snap.spreadValue)} pts</p>
                <p className="text-[11px] tabular-nums text-[var(--dim)]">
                  {isBackspread
                    ? `Entry value ${num(trade.netDebitPts ?? 0)} pts · 2× bought − sold`
                    : isDiagonal
                      ? `Entry debit ${num(trade.netDebitPts ?? 0)} pts · legs on different expiries`
                      : isDebit
                        ? `Entry debit ${num(trade.netDebitPts ?? 0)} pts`
                        : `Entry credit ${num(trade.netCreditPts)} pts`}
                </p>
              </div>
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">Breakeven</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{trade.breakeven.toLocaleString("en-IN")}</p>
                <p className="text-[11px] tabular-nums text-[var(--dim)]">
                  {snap.spot >= trade.breakeven
                    ? `${Math.round(snap.spot - trade.breakeven).toLocaleString("en-IN")} pts cushion`
                    : `${Math.round(trade.breakeven - snap.spot).toLocaleString("en-IN")} pts to breakeven`}
                </p>
              </div>
            </div>

            {isBackspread ? (
              <PnlGauge snap={snap} trade={trade} gaugeMax={Math.max(trade.targetPnl * 2, snap.netPnl * 1.25)} maxLabel="Upside open-ended" />
            ) : (
              <PnlGauge snap={snap} trade={trade} />
            )}

            <div className="mt-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              <p className="rounded-xl border border-[var(--border)] px-3 py-2.5">
                {toTarget != null && toTarget > 0 ? (
                  <><span className="font-semibold text-[#b7791f]">{inr(toTarget)} to go</span> <span className="text-[var(--dim)]">to reach the +{targetPct}% target ({signedInr(trade.targetPnl)}) — exit fires there automatically.</span></>
                ) : (
                  <><span className="font-semibold text-[#0e7a3d]">Target reached</span> <span className="text-[var(--dim)]">— the monitor will exit this trade at the +{targetPct}% target.</span></>
                )}
              </p>
              <p className="rounded-xl border border-[var(--border)] px-3 py-2.5">
                {toStopBuffer != null && toStopBuffer > 0 ? (
                  <><span className="font-semibold text-[var(--text)]">{inr(toStopBuffer)} buffer</span> <span className="text-[var(--dim)]">above the stop-loss ({isBackspread || isDiagonal ? `${inr(trade.stopPnl)} · position value ≈ ${num(trade.stopSpread, 1)} pts` : isDebit ? `${inr(trade.stopPnl)} · spread ≈ ${num(trade.stopSpread, 1)} pts` : `spread ${num(trade.stopSpread, 1)} pts ≈ ${inr(trade.stopPnl)}`}).</span></>
                ) : (
                  <><span className="font-semibold text-[#c62f2f]">Stop-loss zone</span> <span className="text-[var(--dim)]">— the monitor will exit this trade at the stop-loss.</span></>
                )}
              </p>
            </div>
            <ChargesBreakdown snap={snap} />
            <p className="mt-3 text-[11px] leading-relaxed text-[var(--dim)]">
              Spot: Yahoo Finance (^NSEBANK), quote at {istQuote(snap.quoteTime)} — feed may be delayed. Leg prices: Black-Scholes modelled, IV 13.5%, r 6.5%, {trade.sellExpiry ? <>buy leg expiry {fmtExpiryShort(trade.expiry)} · sell leg expiry {fmtExpiryShort(trade.sellExpiry)} — each leg priced to its own expiry</> : <>expiry {fmtExpiryShort(trade.expiry)}</>} — not live option-chain prices.
            </p>
          </>
        ) : (
          <p className="mt-3 text-sm text-[var(--dim)]">Waiting for the first live valuation — tap Refresh.</p>
        )}
      </section>

      {/* Trade detail */}
      <section aria-label={`Trade details — ${trade.strategy}`} className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="text-base font-bold">Today · {fmtDay(trade.tradeDate)}</h3>
        <p className="text-xs text-[var(--dim)]">
          Entered ~{fmtEntered(trade.enteredAt)} IST{trade.entrySpot != null && <> · Entry spot ~{trade.entrySpot.toLocaleString("en-IN")}</>} · Capital {inr(trade.capital)}
          {trade.pot === "b" && trade.lotSize < 70 && <> · Fresh pot, separate from the put-spread chain</>}
          {trade.pot === "b" && trade.lotSize >= 70 && trade.buyStrike === 63800 && trade.capital === 22007 && <> · Pot B after the first call trade settled at +₹2,007</>}
          {trade.pot === "b" && trade.lotSize >= 70 && trade.buyStrike === 63800 && trade.capital === 21774.32 && <> · Pot B stop-loss re-entry — the previous re-entry trade stopped out, leftover capital back in as a bull call spread</>}
          {trade.pot === "b" && trade.lotSize >= 70 && trade.buyStrike === 64000 && <> · Pot B after the 2-lot call trade settled at +₹3,641 — all leftover capital in</>}
          {trade.pot === "b" && trade.lotSize >= 70 && trade.buyStrike === 63900 && <> · Pot B stop-loss re-entry — trade 5 stopped out at −₹1,971, leftover capital back in as a bull call spread</>}
          {trade.pot === "c" && <> · Pot C — fresh ₹20,000, new strategy, entered on the dip (ideal zone 63,600–63,850)</>}
          {trade.pot === "d" && <> · Pot D — fresh ₹20,000, diagonal call spread: the bought call runs to 8 Dec, the sold call expires 1 Dec</>}
        </p>
        <div className="mt-1 divide-y divide-[var(--border)]">
          {legs.map((leg) => (
            <LegRow
              key={leg.label}
              label={leg.label}
              strike={leg.strike}
              optionType={trade.optionType}
              expiryLabel={leg.expiryLabel}
              entry={leg.entry}
              current={leg.current}
              isSell={leg.isSell}
              lotSize={trade.lotSize}
              qty={leg.qty}
            />
          ))}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-[var(--border)] pt-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-[var(--dim)]">{isBackspread ? "Entry value (net debit)" : isDebit ? "Net debit paid" : "Net credit received"}</dt>
            <dd className="font-semibold tabular-nums">
              {isDebit || isBackspread ? `${num(trade.netDebitPts ?? 0)} pts · ${inr(trade.netDebitRs ?? 0)}` : `${num(trade.netCreditPts)} pts · ${inr(trade.netCreditRs)}`}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--dim)]">Max profit</dt>
            <dd className="font-semibold tabular-nums text-[#0e7a3d]">{isBackspread ? "Unlimited" : trade.maxProfit == null ? "—" : signedInr(trade.maxProfit)}</dd>
          </div>
          <div><dt className="text-xs text-[var(--dim)]">Max loss</dt><dd className="font-semibold tabular-nums text-[#c62f2f]">{inr(-trade.maxLoss)}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">Target exit</dt><dd className="font-medium tabular-nums">P&L ≥ {signedInr(trade.targetPnl)} (+{targetPct}%)</dd></div>
          <div>
            <dt className="text-xs text-[var(--dim)]">Stop-loss exit</dt>
            <dd className="font-medium tabular-nums">{isBackspread || isDiagonal ? `P&L ≤ ${inr(trade.stopPnl)} (value ≈ ${num(trade.stopSpread, 1)} pts)` : isDebit ? `P&L ≤ ${inr(trade.stopPnl)} (spread ≈ ${num(trade.stopSpread, 1)} pts)` : `Spread ≥ ${num(trade.stopSpread, 1)} pts`}</dd>
          </div>
          <div><dt className="text-xs text-[var(--dim)]">Otherwise</dt><dd className="font-medium">Squared off at today's 3:30 pm close</dd></div>
        </dl>
        {isDiagonal ? (
          <p className="mt-3 rounded-lg bg-[var(--bg)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
            Why a diagonal? This position <strong className="text-[var(--text)]">buys</strong> the {trade.buyStrike.toLocaleString("en-IN")} CE expiring {fmtExpiryShort(trade.expiry)} and <strong className="text-[var(--text)]">sells</strong> the {trade.sellStrike.toLocaleString("en-IN")} CE expiring {fmtExpiryShort(trade.sellExpiry ?? trade.expiry)} — the near-dated sold call decays faster and part-funds the longer-dated bought call, which keeps its time value after the sold leg expires. The most it can lose is the debit paid plus costs ({inr(trade.maxLoss)}), fixed at entry. Max profit ({signedInr(trade.maxProfit ?? 0)}) and breakeven ({trade.breakeven.toLocaleString("en-IN")}) are modelled at the sold leg's 1 Dec expiry, when the bought leg still has a week of time value left. Live value = {trade.buyStrike.toLocaleString("en-IN")} CE (to 8 Dec) − {trade.sellStrike.toLocaleString("en-IN")} CE (to 1 Dec), each leg priced to its own expiry. The exit decision is made by Muse's monitor — this page shows the live status.
          </p>
        ) : isBackspread ? (
          <p className="mt-3 rounded-lg bg-[var(--bg)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
            Why a backspread? This position <strong className="text-[var(--text)]">sells</strong> 1 lot of the {trade.sellStrike.toLocaleString("en-IN")} CE and <strong className="text-[var(--text)]">buys 2 lots</strong> of the {trade.buyStrike.toLocaleString("en-IN")} CE — the sold call funds most of the two bought ones, so the entry debit is small ({inr(trade.netDebitRs ?? 0)} plus the charges in the breakdown above). If Bank Nifty chops or falls, the loss stays near that debit; the worst point at expiry is {trade.buyStrike.toLocaleString("en-IN")} ({inr(-trade.maxLoss)}). If the rally resumes, the extra bought call makes profits accelerate with no cap. It breaks even at {trade.breakeven.toLocaleString("en-IN")} at expiry. Live value = 2 × {trade.buyStrike.toLocaleString("en-IN")} CE − {trade.sellStrike.toLocaleString("en-IN")} CE. The exit decision is made by Muse's monitor — this page shows the live status.
          </p>
        ) : isDebit ? (
          <p className="mt-3 rounded-lg bg-[var(--bg)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
            Why calls in a bullish market? This spread <strong className="text-[var(--text)]">buys</strong> the {trade.buyStrike.toLocaleString("en-IN")} CE and sells the {trade.sellStrike.toLocaleString("en-IN")} CE — a bullish position with limited risk. It profits if Bank Nifty rises toward or past {trade.sellStrike.toLocaleString("en-IN")} by expiry, breaks even at {trade.breakeven.toLocaleString("en-IN")}, and the most it can lose is the debit paid plus costs ({inr(trade.maxLoss)}), fixed at entry. The exit decision is made by Muse's monitor — this page shows the live status.
          </p>
        ) : (
          <p className="mt-3 rounded-lg bg-[var(--bg)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
            Why puts in a bullish market? This spread <strong className="text-[var(--text)]">sells</strong> puts — a bullish position. It profits if Bank Nifty rises, stays flat, or dips a little (safe down to {trade.breakeven.toLocaleString("en-IN")}); it only loses on a hard fall. The exit decision is made by Muse's monitor — this page shows the live status.
          </p>
        )}
      </section>
    </>
  );
}

function SettledCard({ t }: { t: Trade }) {
  const pnl = t.finalPnl ?? 0;
  const isDebit = t.spreadKind === "debit";
  const isBackspread = t.spreadKind === "backspread";
  const exitSpread =
    t.sellExit != null && t.buyExit != null
      ? isBackspread
        ? ((t.buyQty ?? t.lotSize) / t.lotSize) * t.buyExit - t.sellExit
        : isDebit
          ? t.buyExit - t.sellExit
          : t.sellExit - t.buyExit
      : null;
  return (
    <section aria-label={`Settled trade ${t.tradeDate}`} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[var(--text)]">{fmtDay(t.tradeDate)} · {t.strategy}</p>
          <p className="mt-0.5 text-xs text-[var(--dim)]">Settled at close · Bank Nifty {t.exitSpot != null ? spotFmt(t.exitSpot) : "—"}</p>
        </div>
        <div className="text-right">
          <p className="text-lg font-bold tabular-nums" style={{ color: pnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>{signedInr(pnl)}</p>
          <p className="text-xs tabular-nums text-[var(--dim)]">{t.finalPnlPct != null ? `${t.finalPnlPct.toFixed(2)}%` : ""} of {inr(t.capital)}</p>
        </div>
      </div>
      <div className="mt-3 divide-y divide-[var(--border)] border-t border-[var(--border)]">
        <LegRow label="SELL" strike={t.sellStrike} optionType={t.optionType} expiryLabel={fmtExpiry(t.sellExpiry ?? t.expiry)} entry={t.sellEntry} current={t.sellExit ?? undefined} isSell lotSize={t.lotSize} qty={t.lotSize} />
        <LegRow label="BUY" strike={t.buyStrike} optionType={t.optionType} expiryLabel={fmtExpiry(t.expiry)} entry={t.buyEntry} current={t.buyExit ?? undefined} isSell={false} lotSize={t.lotSize} qty={t.buyQty ?? t.lotSize} />
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-[var(--border)] pt-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-[var(--dim)]">{isBackspread ? "Entry value (net debit)" : isDebit ? "Net debit" : "Net credit"}</dt>
          <dd className="font-medium tabular-nums text-[var(--text)]">
            {isDebit || isBackspread ? `${num(t.netDebitPts ?? 0)} pts · ${inr(t.netDebitRs ?? 0)}` : `${num(t.netCreditPts)} pts · ${inr(t.netCreditRs)}`}
          </dd>
        </div>
        <div><dt className="text-xs text-[var(--dim)]">{isBackspread ? "Exit value" : "Exit spread"}</dt><dd className="font-medium tabular-nums text-[var(--text)]">{exitSpread != null ? `${num(exitSpread)} pts` : "—"}</dd></div>
        <div><dt className="text-xs text-[var(--dim)]">Exit reason</dt><dd className="font-medium text-[var(--text)]">{t.exitReason === "close" ? "Squared off at close" : t.exitReason === "target" ? "Target hit" : t.exitReason === "stop-loss" ? "Stop-loss hit" : "—"}</dd></div>
        <div><dt className="text-xs text-[var(--dim)]">Capital after</dt><dd className="font-medium tabular-nums text-[var(--text)]">{t.capitalAfter != null ? inr(t.capitalAfter) : "—"}</dd></div>
      </dl>
    </section>
  );
}

function ResearchGauge({ snap, min, max, maxLabel, stopLabel }: { snap: Snapshot; min: number; max: number; maxLabel: string; stopLabel: string }) {
  const pct = (v: number) => Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));
  const cur = pct(snap.netPnl);
  const zero = pct(0);
  const positive = snap.netPnl >= 0;
  return (
    <div className="mt-5" aria-label="Progress between stop-loss and max profit">
      <div className="relative h-3 rounded-full bg-[var(--border)]">
        <div
          className="absolute inset-y-0 rounded-full"
          style={{
            left: `${Math.min(zero, cur)}%`,
            width: `${Math.abs(cur - zero)}%`,
            background: positive ? "#0e7a3d" : "#c62f2f",
          }}
        />
        <div className="absolute inset-y-[-4px] w-[2px] bg-[var(--text)]" style={{ left: `${zero}%` }} title="₹0" />
        <div
          className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[var(--surface)] shadow"
          style={{ left: `${cur}%`, background: positive ? "#0e7a3d" : "#c62f2f" }}
        />
      </div>
      <div className="mt-2 flex justify-between text-[11px] font-medium text-[var(--dim)]">
        <span>{stopLabel}</span>
        <span>₹0</span>
        <span>{maxLabel}</span>
      </div>
    </div>
  );
}

function ResearchLegRow({ label, strike, optionType, expiryLabel, entry, current, isSell, qty }: { label: string; strike: number; optionType: string; expiryLabel: string; entry: number; current?: number | null; isSell: boolean; qty: number }) {
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <div>
        <p className="text-sm font-semibold text-[var(--text)]">
          <span className={isSell ? "text-[#c62f2f]" : "text-[#0e7a3d]"}>{label}</span>{" "}
          {strike.toLocaleString("en-IN")} {optionType}
        </p>
        <p className="text-xs text-[var(--dim)]">1 lot · {qty} qty · Expiry {expiryLabel}</p>
      </div>
      <div className="text-right tabular-nums">
        <p className="text-xs text-[var(--dim)]">Entry <span className="font-medium text-[var(--text)]">₹{num(entry)}</span></p>
        {current != null && (
          <p className="text-xs text-[var(--dim)]">Now (modelled) <span className="font-semibold text-[var(--text)]">₹{num(current)}</span></p>
        )}
      </div>
    </div>
  );
}

function CondorPosition({ position }: { position: Position }) {
  const trade = position.trade;
  const snap = position.snapshot;
  const pnlPositive = (snap?.netPnl ?? 0) >= 0;
  const toStopBuffer = snap ? snap.netPnl - trade.stopPnl : null;
  const expiryLabel = fmtExpiry(trade.expiry);
  const legs = [
    { label: "SELL", strike: trade.sellStrike, optionType: "CE", entry: trade.sellEntry, current: snap?.sellCurrent, isSell: true },
    { label: "BUY", strike: trade.buyStrike, optionType: "CE", entry: trade.buyEntry, current: snap?.buyCurrent, isSell: false },
    { label: "SELL", strike: trade.leg3Strike ?? 0, optionType: trade.leg3Type ?? "PE", entry: trade.leg3Entry ?? 0, current: snap?.leg3Current, isSell: true },
    { label: "BUY", strike: trade.leg4Strike ?? 0, optionType: trade.leg4Type ?? "PE", entry: trade.leg4Entry ?? 0, current: snap?.leg4Current, isSell: false },
  ];
  return (
    <>
      <section aria-label="Live profit and loss — Iron condor, Pot E" className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="text-base font-bold">{trade.strategy}</h3>
          <span className="rounded-full bg-[#0e7a3d]/15 px-2 py-0.5 text-[11px] font-bold text-[#0e7a3d]">● OPEN</span>
          <span className="rounded-full bg-[#b7791f]/15 px-2 py-0.5 text-[11px] font-bold text-[#b7791f]">POT E · NIFTY · RESEARCH</span>
        </div>
        {snap ? (
          <>
            <p className="mt-3 text-sm font-medium text-[var(--dim)]">Net P&L now</p>
            <p className="mt-1 text-5xl font-extrabold tabular-nums tracking-tight" style={{ color: pnlPositive ? "#0e7a3d" : "#c62f2f" }}>
              {signedInr(snap.netPnl)}
            </p>
            <p className="mt-1 text-sm tabular-nums text-[var(--dim)]">
              {snap.netPnlPct >= 0 ? "+" : ""}{snap.netPnlPct.toFixed(2)}% of capital {inr(trade.capital)} · {chargesNote(snap, trade.costs)}
            </p>
            <div className="mt-4 grid grid-cols-3 gap-3">
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">NIFTY spot</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{spotFmt(snap.spot)}</p>
                {snap.prevClose != null && (
                  <p className="text-[11px] tabular-nums" style={{ color: snap.spot >= snap.prevClose ? "#0e7a3d" : "#c62f2f" }}>
                    {snap.spot >= snap.prevClose ? "▲" : "▼"} {Math.abs(snap.spot - snap.prevClose).toFixed(2)} today
                  </p>
                )}
              </div>
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">Cost to close now</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{num(snap.spreadValue)} pts</p>
                <p className="text-[11px] tabular-nums text-[var(--dim)]">Entry credit {num(trade.netCreditPts)} pts · both wings</p>
              </div>
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">Breakevens</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{trade.breakeven.toLocaleString("en-IN")} · {(trade.breakeven2 ?? 0).toLocaleString("en-IN")}</p>
                <p className="text-[11px] tabular-nums text-[var(--dim)]">
                  {snap.spot >= trade.breakeven && snap.spot <= (trade.breakeven2 ?? Infinity)
                    ? "Spot inside the profit zone"
                    : "Spot outside the profit zone"}
                </p>
              </div>
            </div>
            <ResearchGauge snap={snap} min={trade.stopPnl} max={trade.maxProfit ?? 0} maxLabel={`Max ${signedInr(trade.maxProfit ?? 0)}`} stopLabel={`Stop-loss ${inr(trade.stopPnl)}`} />
            <div className="mt-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              <p className="rounded-xl border border-[var(--border)] px-3 py-2.5">
                <span className="font-semibold text-[var(--text)]">No profit target</span>{" "}
                <span className="text-[var(--dim)]">— this condor is held to expiry on {fmtExpiry(trade.expiry)}; it exits early only if the stop-loss is hit.</span>
              </p>
              <p className="rounded-xl border border-[var(--border)] px-3 py-2.5">
                {toStopBuffer != null && toStopBuffer > 0 ? (
                  <><span className="font-semibold text-[var(--text)]">{inr(toStopBuffer)} buffer</span> <span className="text-[var(--dim)]">above the stop-loss ({inr(trade.stopPnl)} · cost to close ≈ {num(trade.stopSpread, 1)} pts).</span></>
                ) : (
                  <><span className="font-semibold text-[#c62f2f]">Stop-loss zone</span> <span className="text-[var(--dim)]">— the monitor will exit this trade at the stop-loss.</span></>
                )}
              </p>
            </div>
            <ChargesBreakdown snap={snap} />
            <p className="mt-3 text-[11px] leading-relaxed text-[var(--dim)]">
              NIFTY: Yahoo Finance (^NSEI), quote at {istQuote(snap.quoteTime)} — feed may be delayed. Leg prices: Black-Scholes modelled, sigma = India VIX{snap.vix != null ? <> ({snap.vix.toFixed(2)}, live)</> : ""}, r 6.5%, expiry {fmtExpiryShort(trade.expiry)} — not live option-chain prices.
            </p>
          </>
        ) : (
          <p className="mt-3 text-sm text-[var(--dim)]">Waiting for the first live valuation — tap Refresh.</p>
        )}
      </section>

      <section aria-label="Trade details — Iron condor, Pot E" className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="text-base font-bold">Today · {fmtDay(trade.tradeDate)}</h3>
        <p className="text-xs text-[var(--dim)]">
          Entered ~{fmtEntered(trade.enteredAt)} IST{trade.entrySpot != null && <> · Entry spot ~{trade.entrySpot.toLocaleString("en-IN")}</>} · Capital {inr(trade.capital)} · Pot E — research programme, separate from Pots A–D
        </p>
        <div className="mt-1 divide-y divide-[var(--border)]">
          {legs.map((leg, i) => (
            <ResearchLegRow key={i} label={leg.label} strike={leg.strike} optionType={leg.optionType} expiryLabel={expiryLabel} entry={leg.entry} current={leg.current} isSell={leg.isSell} qty={trade.lotSize} />
          ))}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-[var(--border)] pt-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-[var(--dim)]">Net credit received</dt>
            <dd className="font-semibold tabular-nums">{num(trade.netCreditPts)} pts · {inr(trade.netCreditRs)}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--dim)]">Max profit</dt>
            <dd className="font-semibold tabular-nums text-[#0e7a3d]">{trade.maxProfit == null ? "—" : signedInr(trade.maxProfit)}</dd>
          </div>
          <div><dt className="text-xs text-[var(--dim)]">Max loss</dt><dd className="font-semibold tabular-nums text-[#c62f2f]">{inr(-trade.maxLoss)}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">Target exit</dt><dd className="font-medium">None — holds to expiry</dd></div>
          <div>
            <dt className="text-xs text-[var(--dim)]">Stop-loss exit</dt>
            <dd className="font-medium tabular-nums">P&L ≤ {inr(trade.stopPnl)} (cost to close ≈ {num(trade.stopSpread, 1)} pts)</dd>
          </div>
          <div><dt className="text-xs text-[var(--dim)]">Otherwise</dt><dd className="font-medium">Held to expiry — {fmtExpiry(trade.expiry)}</dd></div>
        </dl>
        <p className="mt-3 rounded-lg bg-[var(--bg)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
          Why a condor? This position <strong className="text-[var(--text)]">sells</strong> the {trade.sellStrike.toLocaleString("en-IN")} CE and {trade.leg3Strike?.toLocaleString("en-IN")} PE and <strong className="text-[var(--text)]">buys</strong> the {trade.buyStrike.toLocaleString("en-IN")} CE and {trade.leg4Strike?.toLocaleString("en-IN")} PE as protection — a defined-risk, market-neutral structure. It keeps the full {inr(trade.netCreditRs)} credit if NIFTY expires between {trade.breakeven.toLocaleString("en-IN")} and {(trade.breakeven2 ?? 0).toLocaleString("en-IN")} on {fmtExpiryShort(trade.expiry)}, and the most it can lose is {inr(trade.maxLoss)}, fixed at entry. Live value = cost to close both wings at modelled prices. The exit decision is made by Muse's monitor — this page shows the live status.
        </p>
      </section>
    </>
  );
}

function CalendarPosition({ position }: { position: Position }) {
  const trade = position.trade;
  const snap = position.snapshot;
  const pnlPositive = (snap?.netPnl ?? 0) >= 0;
  const toStopBuffer = snap ? snap.netPnl - trade.stopPnl : null;
  return (
    <>
      <section aria-label="Live profit and loss — Calendar spread, Pot G" className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="text-base font-bold">{trade.strategy}</h3>
          <span className="rounded-full bg-[#0e7a3d]/15 px-2 py-0.5 text-[11px] font-bold text-[#0e7a3d]">● OPEN</span>
          <span className="rounded-full bg-[#b7791f]/15 px-2 py-0.5 text-[11px] font-bold text-[#b7791f]">POT G · NIFTY · RESEARCH</span>
        </div>
        {snap ? (
          <>
            <p className="mt-3 text-sm font-medium text-[var(--dim)]">Net P&L now</p>
            <p className="mt-1 text-5xl font-extrabold tabular-nums tracking-tight" style={{ color: pnlPositive ? "#0e7a3d" : "#c62f2f" }}>
              {signedInr(snap.netPnl)}
            </p>
            <p className="mt-1 text-sm tabular-nums text-[var(--dim)]">
              {snap.netPnlPct >= 0 ? "+" : ""}{snap.netPnlPct.toFixed(2)}% of capital {inr(trade.capital)} · {chargesNote(snap, trade.costs)}
            </p>
            <div className="mt-4 grid grid-cols-3 gap-3">
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">NIFTY spot</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{spotFmt(snap.spot)}</p>
                {snap.prevClose != null && (
                  <p className="text-[11px] tabular-nums" style={{ color: snap.spot >= snap.prevClose ? "#0e7a3d" : "#c62f2f" }}>
                    {snap.spot >= snap.prevClose ? "▲" : "▼"} {Math.abs(snap.spot - snap.prevClose).toFixed(2)} today
                  </p>
                )}
              </div>
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">Position value now</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{num(snap.spreadValue)} pts</p>
                <p className="text-[11px] tabular-nums text-[var(--dim)]">Entry debit {num(trade.netDebitPts ?? 0)} pts · far leg − near leg</p>
              </div>
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">Stop-loss</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{inr(trade.stopPnl)}</p>
                <p className="text-[11px] tabular-nums text-[var(--dim)]">At value ≈ {num(trade.stopSpread, 1)} pts</p>
              </div>
            </div>
            <ResearchGauge snap={snap} min={trade.stopPnl} max={Math.max(-trade.stopPnl, snap.netPnl)} maxLabel="Max profit —" stopLabel={`Stop-loss ${inr(trade.stopPnl)}`} />
            <div className="mt-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              <p className="rounded-xl border border-[var(--border)] px-3 py-2.5">
                <span className="font-semibold text-[var(--text)]">Exits at the near expiry</span>{" "}
                <span className="text-[var(--dim)]">— the sold leg expires {fmtExpiry(trade.sellExpiry ?? trade.expiry)}; the position is closed or rolled by the monitor then.</span>
              </p>
              <p className="rounded-xl border border-[var(--border)] px-3 py-2.5">
                {toStopBuffer != null && toStopBuffer > 0 ? (
                  <><span className="font-semibold text-[var(--text)]">{inr(toStopBuffer)} buffer</span> <span className="text-[var(--dim)]">above the stop-loss ({inr(trade.stopPnl)} · position value ≈ {num(trade.stopSpread, 1)} pts).</span></>
                ) : (
                  <><span className="font-semibold text-[#c62f2f]">Stop-loss zone</span> <span className="text-[var(--dim)]">— the monitor will exit this trade at the stop-loss.</span></>
                )}
              </p>
            </div>
            <ChargesBreakdown snap={snap} />
            <p className="mt-3 text-[11px] leading-relaxed text-[var(--dim)]">
              NIFTY: Yahoo Finance (^NSEI), quote at {istQuote(snap.quoteTime)} — feed may be delayed. Leg prices: Black-Scholes modelled, sigma = India VIX{snap.vix != null ? <> ({snap.vix.toFixed(2)}, live)</> : ""}, r 6.5%, buy leg expiry {fmtExpiryShort(trade.expiry)} · sell leg expiry {fmtExpiryShort(trade.sellExpiry ?? trade.expiry)} — each leg priced to its own expiry, not live option-chain prices.
            </p>
          </>
        ) : (
          <p className="mt-3 text-sm text-[var(--dim)]">Waiting for the first live valuation — tap Refresh.</p>
        )}
      </section>

      <section aria-label="Trade details — Calendar spread, Pot G" className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="text-base font-bold">Today · {fmtDay(trade.tradeDate)}</h3>
        <p className="text-xs text-[var(--dim)]">
          Entered ~{fmtEntered(trade.enteredAt)} IST{trade.entrySpot != null && <> · Entry spot ~{trade.entrySpot.toLocaleString("en-IN")}</>} · Capital {inr(trade.capital)} · Pot G — research programme, separate from Pots A–D
        </p>
        <div className="mt-1 divide-y divide-[var(--border)]">
          <ResearchLegRow label="SELL" strike={trade.sellStrike} optionType={trade.optionType} expiryLabel={fmtExpiry(trade.sellExpiry ?? trade.expiry)} entry={trade.sellEntry} current={snap?.sellCurrent} isSell qty={trade.lotSize} />
          <ResearchLegRow label="BUY" strike={trade.buyStrike} optionType={trade.optionType} expiryLabel={fmtExpiry(trade.expiry)} entry={trade.buyEntry} current={snap?.buyCurrent} isSell={false} qty={trade.lotSize} />
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-[var(--border)] pt-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-[var(--dim)]">Net debit paid</dt>
            <dd className="font-semibold tabular-nums">{num(trade.netDebitPts ?? 0)} pts · {inr(trade.netDebitRs ?? 0)}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--dim)]">Max profit</dt>
            <dd className="font-semibold tabular-nums text-[#0e7a3d]">—</dd>
          </div>
          <div><dt className="text-xs text-[var(--dim)]">Max loss</dt><dd className="font-semibold tabular-nums text-[#c62f2f]">{inr(-trade.maxLoss)}</dd></div>
          <div>
            <dt className="text-xs text-[var(--dim)]">Stop-loss exit</dt>
            <dd className="font-medium tabular-nums">P&L ≤ {inr(trade.stopPnl)} (value ≈ {num(trade.stopSpread, 1)} pts)</dd>
          </div>
          <div><dt className="text-xs text-[var(--dim)]">Otherwise</dt><dd className="font-medium">Closed at the sold leg's expiry — {fmtExpiry(trade.sellExpiry ?? trade.expiry)}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">Strike</dt><dd className="font-medium tabular-nums">{trade.buyStrike.toLocaleString("en-IN")} CE, both legs</dd></div>
        </dl>
        <p className="mt-3 rounded-lg bg-[var(--bg)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
          Why a calendar? This position <strong className="text-[var(--text)]">sells</strong> the {trade.sellStrike.toLocaleString("en-IN")} CE expiring {fmtExpiryShort(trade.sellExpiry ?? trade.expiry)} and <strong className="text-[var(--text)]">buys</strong> the same strike expiring {fmtExpiryShort(trade.expiry)} — the near-dated sold call decays faster than the bought one, so the spread gains value as the near expiry approaches if NIFTY stays near the strike. The most it can lose is the debit paid ({inr(trade.maxLoss)} including costs), fixed at entry; max profit depends on volatility when the near leg expires, so it isn't quoted as a fixed figure. Live value = {trade.buyStrike.toLocaleString("en-IN")} CE (to {fmtExpiryShort(trade.expiry)}) − {trade.sellStrike.toLocaleString("en-IN")} CE (to {fmtExpiryShort(trade.sellExpiry ?? trade.expiry)}), each leg priced to its own expiry. The exit decision is made by Muse's monitor — this page shows the live status.
        </p>
      </section>
    </>
  );
}

function AwaitingCard({ pot, strategy, condition, cashValue }: { pot: string; strategy: string; condition: string; cashValue?: number }) {
  return (
    <section aria-label={`Pot ${pot} — awaiting entry`} className="mt-4 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-base font-bold">{strategy}</h3>
        <span className="rounded-full bg-[var(--border)] px-2 py-0.5 text-[11px] font-bold text-[var(--dim)]">AWAITING ENTRY</span>
        <span className="rounded-full bg-[#b7791f]/15 px-2 py-0.5 text-[11px] font-bold text-[#b7791f]">POT {pot} · NIFTY · RESEARCH</span>
      </div>
      <p className="mt-3 text-2xl font-extrabold tabular-nums tracking-tight">{inr(cashValue ?? 25000)} <span className="text-sm font-semibold text-[var(--dim)]">in cash — no position yet</span></p>
      <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{condition}</p>
      <p className="mt-2 text-[11px] text-[var(--dim)]">NIFTY · 1 lot = 65 when it enters · a daily watch checks this rule and places the paper trade here when it fires.</p>
    </section>
  );
}

function ResearchSettledCard({ t }: { t: Trade }) {
  const pnl = t.finalPnl ?? 0;
  const isCondor = t.spreadKind === "condor";
  return (
    <section aria-label={`Settled research trade ${t.tradeDate}`} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[var(--text)]">{fmtDay(t.tradeDate)} · {t.strategy} · Pot {t.pot.toUpperCase()}</p>
          <p className="mt-0.5 text-xs text-[var(--dim)]">Settled · NIFTY {t.exitSpot != null ? spotFmt(t.exitSpot) : "—"}</p>
        </div>
        <div className="text-right">
          <p className="text-lg font-bold tabular-nums" style={{ color: pnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>{signedInr(pnl)}</p>
          <p className="text-xs tabular-nums text-[var(--dim)]">{t.finalPnlPct != null ? `${t.finalPnlPct.toFixed(2)}%` : ""} of {inr(t.capital)}</p>
        </div>
      </div>
      <div className="mt-3 divide-y divide-[var(--border)] border-t border-[var(--border)]">
        <ResearchLegRow label="SELL" strike={t.sellStrike} optionType={t.optionType} expiryLabel={fmtExpiry(t.sellExpiry ?? t.expiry)} entry={t.sellEntry} current={t.sellExit} isSell qty={t.lotSize} />
        <ResearchLegRow label="BUY" strike={t.buyStrike} optionType={t.optionType} expiryLabel={fmtExpiry(t.expiry)} entry={t.buyEntry} current={t.buyExit} isSell={false} qty={t.lotSize} />
        {isCondor && t.leg3Strike != null && (
          <ResearchLegRow label="SELL" strike={t.leg3Strike} optionType={t.leg3Type ?? "PE"} expiryLabel={fmtExpiry(t.expiry)} entry={t.leg3Entry ?? 0} isSell qty={t.lotSize} />
        )}
        {isCondor && t.leg4Strike != null && (
          <ResearchLegRow label="BUY" strike={t.leg4Strike} optionType={t.leg4Type ?? "PE"} expiryLabel={fmtExpiry(t.expiry)} entry={t.leg4Entry ?? 0} isSell={false} qty={t.lotSize} />
        )}
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-[var(--border)] pt-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-[var(--dim)]">{isCondor ? "Net credit" : "Net debit"}</dt>
          <dd className="font-medium tabular-nums text-[var(--text)]">
            {isCondor ? `${num(t.netCreditPts)} pts · ${inr(t.netCreditRs)}` : `${num(t.netDebitPts ?? 0)} pts · ${inr(t.netDebitRs ?? 0)}`}
          </dd>
        </div>
        <div><dt className="text-xs text-[var(--dim)]">Exit reason</dt><dd className="font-medium text-[var(--text)]">{t.exitReason === "close" ? "Squared off at close" : t.exitReason === "target" ? "Target hit" : t.exitReason === "stop-loss" ? "Stop-loss hit" : "—"}</dd></div>
        <div><dt className="text-xs text-[var(--dim)]">Capital after</dt><dd className="font-medium tabular-nums text-[var(--text)]">{t.capitalAfter != null ? inr(t.capitalAfter) : "—"}</dd></div>
        <div><dt className="text-xs text-[var(--dim)]">Max loss at entry</dt><dd className="font-medium tabular-nums text-[var(--text)]">{inr(t.maxLoss)}</dd></div>
      </dl>
    </section>
  );
}

// ── 30-Strategy Research Programme (₹74,028) ─────────────────────────────
// Static research catalogue from the institutional F&O strategy research
// brief: 30 strategies in the user's numbered order. Research & backtesting
// stage only — no positions, no capital deployed. Backtest figures are the
// 5-year results (Nov 2021–Nov 2026, real NIFTY/BANKNIFTY daily data,
// Black-Scholes modelled premiums at India VIX, real Zerodha-style costs).
type StrategyResearch = {
  n: number;
  name: string;
  group: "tested" | "running" | "notvalidated";
  status: string;
  feasibility: string;
  capitalNeeded?: string;
};

const NOT_VALIDATED_STATUS = "Not validated — needs intraday/OI data (not available); no results claimed";
const NOT_VALIDATED_FEASIBILITY = "Not feasible — unevaluated (no data)";

const STRATEGY_RESEARCH: StrategyResearch[] = [
  { n: 1, name: "Opening Range Breakout", group: "tested", status: "Backtested 59 days intraday (single rising regime): net +₹93,038 · PF 1.68 · Win 50.0% · 58 trades — short-window only", feasibility: "Not feasible at ₹2,468 sleeve — futures form needs ≈ ₹1.76 lakh margin" },
  { n: 2, name: "VWAP Reversal", group: "tested", status: "Backtested 59 days (VWAP proxy — no volume in index data): net +₹5,809 · PF 1.37 · only 6 trades — inconclusive", feasibility: "Not feasible — unevaluated at any reliable sample" },
  { n: 3, name: "VWAP Trend Following", group: "tested", status: "Backtested 59 days (VWAP proxy, single rising regime): net +₹1,34,864 · PF 1.76 · Win 59.0% · 61 trades — short-window only", feasibility: "Not feasible at ₹2,468 sleeve — futures form needs ≈ ₹1.76 lakh margin" },
  { n: 4, name: "Supertrend Momentum (daily proxy)", group: "tested", status: "Backtested 5y (daily futures proxy): net +₹2,96,313 · PF 1.57 · Win 45.8% · Max drawdown −₹3,00,432", feasibility: "Not feasible — futures margin ≈ ₹1.76 lakh/lot and drawdown exceeds the capital base" },
  { n: 5, name: "EMA Crossover", group: "tested", status: "Backtested 5y (daily futures proxy): net +₹3,40,259 · PF 1.60 · Win 41.4% · Max drawdown −₹3,77,887", feasibility: "Not feasible — futures margin ≈ ₹1.76 lakh/lot and drawdown exceeds the capital base" },
  { n: 6, name: "RSI Mean Reversion", group: "tested", status: "Backtested 5y: net −₹1,19,624 · PF 0.92 · Win 63.2% (daily futures proxy)", feasibility: "Not feasible (negative expectancy)" },
  { n: 7, name: "MACD Momentum", group: "tested", status: "Backtested 5y (daily futures proxy): net +₹3,98,371 · PF 1.62 · Win 34.8% · Max drawdown −₹1,82,131", feasibility: "Not feasible — futures margin ≈ ₹1.76 lakh/lot and drawdown exceeds the capital base" },
  { n: 8, name: "Previous Day High/Low Breakout", group: "tested", status: "Backtested 5y (daily futures proxy): net +₹2,04,476 · PF 1.18 · Win 54.3% · Max drawdown −₹1,54,639", feasibility: "Not feasible — futures margin ≈ ₹1.76 lakh/lot and drawdown exceeds the capital base" },
  { n: 9, name: "CPR Breakout", group: "tested", status: "Backtested 59 days intraday (single rising regime): net +₹25,645 · PF 1.28 · Win 54.5% · 33 trades — short-window only", feasibility: "Not feasible at ₹2,468 sleeve — futures form needs ≈ ₹1.76 lakh margin" },
  { n: 10, name: "First Hour High/Low Breakout", group: "tested", status: "Backtested 59 days intraday (single rising regime): net +₹98,517 · PF 1.90 · Win 54.5% · 55 trades — short-window only", feasibility: "Not feasible at ₹2,468 sleeve — futures form needs ≈ ₹1.76 lakh margin" },
  { n: 11, name: "ATM Momentum Buying", group: "tested", status: "Backtested 59 days intraday (modelled premiums, single rising regime): net +₹55,535 · PF 1.53 · Win 49.5% · 99 trades — short-window only", feasibility: "Not feasible at ₹2,468 sleeve — needs ≈ ₹10,000+ premium budget" },
  { n: 12, name: "OTM Momentum Buying", group: "tested", status: "Backtested 59 days intraday (modelled premiums, single rising regime): net +₹34,317 · PF 1.41 · Win 41.7% · 108 trades — short-window only", feasibility: "Not feasible at ₹2,468 sleeve — needs ≈ ₹10,000+ premium budget" },
  { n: 13, name: "ATM Breakout Buying", group: "tested", status: "Backtested via #11 ATM Momentum Buying (same breakout-triggered ATM buying — not double-counted): net +₹55,535 · PF 1.53 · 99 trades — short-window only", feasibility: "Not feasible at ₹2,468 sleeve — needs ≈ ₹10,000+ premium budget" },
  { n: 14, name: "Volatility Expansion Buying", group: "tested", status: "Backtested 59 days intraday: net +₹7,219 · PF 3.41 · only 9 trades — insufficient sample", feasibility: "Not feasible — unproven (sample too small)" },
  { n: 15, name: "Gamma Scalping", group: "notvalidated", status: "Not validated — needs live intraday option quotes; neither Yahoo nor NSE bhavcopy provides them (bhavcopy is settlement-only), and hedging a modelled book against its own model would be circular", feasibility: "Not feasible — unevaluated" },
  { n: 16, name: "Trend-Based Option Buying (intraday form)", group: "notvalidated", status: "Not validated standalone — its intraday relatives were profitable in the 59-day window, but its daily form lost over 5 years (PF 0.88)", feasibility: "Not feasible — negative expectancy in the 5y form" },
  { n: 17, name: "Time-Based Momentum Buying", group: "tested", status: "Backtested 59 days intraday (modelled premiums, single rising regime): net +₹20,891 · PF 1.55 · Win 42.2% · 45 trades — short-window only", feasibility: "Not feasible at ₹2,468 sleeve — needs ≈ ₹10,000+ premium budget" },
  { n: 18, name: "Iron Condor", group: "tested", status: "Backtested 5y: net +₹1,04,120 · PF 1.31 · Win 75.6%", feasibility: "Feasible with restrictions", capitalNeeded: "≈ ₹65,000–75,000 (SPAN margin, 1 lot)" },
  { n: 19, name: "Iron Butterfly", group: "tested", status: "Backtested 5y: net +₹77,033 · PF 1.08 · Win 53.5%", feasibility: "Not feasible (drawdown −₹1,52,114 unsurvivable at this capital)" },
  { n: 20, name: "Bull Call Spread", group: "tested", status: "Backtested 5y: net −₹25,589 · PF 0.88 · Win 38.2%", feasibility: "Not feasible (negative expectancy)" },
  { n: 21, name: "Bear Put Spread", group: "tested", status: "Backtested 5y: net +₹6,989 · PF 1.04 · Win 38.9%", feasibility: "Feasible with restrictions", capitalNeeded: "≈ debit, ~₹11,000" },
  { n: 22, name: "Bull Put Spread", group: "tested", status: "Backtested 5y: net +₹2,440 (≥25-pt credit filter) · PF 1.05 · Win 71.9%", feasibility: "Feasible with restrictions", capitalNeeded: "≈ ₹35,000–55,000 (hedged spread margin)" },
  { n: 23, name: "Bear Call Spread", group: "tested", status: "Backtested 5y: net −₹3,707 · PF 0.96 · Win 64.8%", feasibility: "Not feasible — negative expectancy after costs" },
  { n: 24, name: "Calendar Spread", group: "tested", status: "Backtested 5y: net +₹2,713 · PF 1.01 · Win 52.0%", feasibility: "Feasible with restrictions", capitalNeeded: "≈ debit, ~₹8,500" },
  { n: 25, name: "Bollinger Band Mean Reversion", group: "tested", status: "Backtested 5y (daily futures proxy): net +₹1,87,439 · PF 1.74 · Win 60.9% · Max drawdown −₹2,12,081 · only 23 trades (small sample)", feasibility: "Not feasible — futures margin ≈ ₹1.76 lakh/lot and drawdown exceeds the capital base" },
  { n: 26, name: "Pairs Trading", group: "tested", status: "Backtested 5y: net +₹10,264 · PF 1.64 · Win 65.5% (HDFCBANK vs ICICIBANK)", feasibility: "Not feasible at this allocation (needs ≈ ₹1,00,000 for both legs)" },
  { n: 27, name: "Statistical Arbitrage", group: "tested", status: "Basket form not validated — a multi-stock basket universe is not available from Yahoo/NSE free data; Pairs Trading (#26) remains its validated representative", feasibility: "Not feasible at this allocation" },
  { n: 28, name: "Open Interest + Price Action", group: "tested", status: "Backtested 5y (real NSE bhavcopy OI, 1,234 days): net +₹1,32,282 · PF 1.43 · Win 48.4% · 124 trades — caveat: the OI gate fired on 96.5% of days, so selectivity is low", feasibility: "Feasible with restrictions — runs as weekly debit spreads; live cost ≈ debit ~₹11,000" },
  { n: 29, name: "PCR + Option Chain Analysis", group: "tested", status: "Backtested 5y (real NSE bhavcopy OI): only 6 trades — PCR extremes are rare (PCR < 0.6 occurred once in 5 years) · net −₹18,558 · PF 0.32 — insufficient sample, inconclusive", feasibility: "Not feasible — unproven (sample too small)" },
  { n: 30, name: "IV Rank + IV Percentile", group: "tested", status: "Backtested 5y (IV-rank gated iron condor, VIX percentile ≥ 50): net +₹91,738 · PF 1.49 · Win 76.7% · Max drawdown −₹30,921 · 60 trades", feasibility: "Feasible with restrictions — a filter on strategy 18 (Iron Condor); live needs condor margin ≈ ₹65,000–75,000" },
];

function StrategyResearchCard({ s }: { s: StrategyResearch }) {
  const badge =
    s.group === "tested"
      ? { label: "BACKTESTED", color: "#0e7a3d" }
      : s.group === "running"
        ? { label: "TEST RUNNING", color: "#b45309" }
        : { label: "NOT VALIDATED", color: "var(--dim)" };
  return (
    <article className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-bold leading-snug">
          <span className="tabular-nums text-[var(--dim)]">{s.n}.</span> {s.name}
        </h3>
        <span className="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wide" style={{ color: badge.color, borderColor: badge.color }}>
          {badge.label}
        </span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-[var(--text)]">{s.status}</p>
      <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
        <span className="font-semibold">Feasibility:</span> {s.feasibility}
      </p>
      {s.capitalNeeded && (
        <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
          <span className="font-semibold">Live capital needed:</span> {s.capitalNeeded}
        </p>
      )}
    </article>
  );
}

// ── Main Pool ────────────────────────────────────────────────────────────
// The single capital pool at the top of the app, and the ONLY place with
// capital controls — pot cards below carry no capital buttons at all.
// Every pot and Live Deployment sleeve is funded from this pool:
// Total = Allocated (the value of all pots and sleeves) + Free cash
// (unallocated money in the pool). Add capital puts new money into Free
// cash; Withdraw takes money out and is capped at Free cash. The
// Distribute control moves money between the pool and any selected pot:
// "Distribute to pot" sends pool free cash into the pot (capped at Free
// cash); "Return to pool" sends the pot's available cash (pot value minus
// capital locked in its open positions) back. Caps are checked here for
// instant feedback and again server-side (adjustPoolCapital /
// transferCapital). All movements are dated records in the pool's
// expandable history; they never change any P&L figure.
type PotOption = { id: string; label: string; availableCash: number };

function MainPoolCard({ pool, potOptions }: { pool: PoolSummary; potOptions: PotOption[] }) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"deposit" | "withdraw" | null>(null);
  const [amountText, setAmountText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [showFlows, setShowFlows] = useState(false);

  const adjust = useMutation({
    mutationFn: async (args: { amount: number; direction: "deposit" | "withdraw" }) =>
      api.adjustPoolCapital(args),
    onSuccess: (dash) => {
      queryClient.setQueryData(["dashboard-live"], dash);
      setMode(null);
      setAmountText("");
      setError(null);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't save that adjustment — try again."),
  });

  // Distribute / return: move money between the pool and the selected pot.
  const [selectedPot, setSelectedPot] = useState("");
  const [distAmountText, setDistAmountText] = useState("");
  const [distError, setDistError] = useState<string | null>(null);
  const selected = potOptions.find((o) => o.id === selectedPot) ?? potOptions[0];

  const transfer = useMutation({
    mutationFn: async (args: { potId: string; amount: number; direction: "distribute" | "return" }) =>
      api.transferCapital(args),
    onSuccess: (dash) => {
      queryClient.setQueryData(["dashboard-live"], dash);
      setDistAmountText("");
      setDistError(null);
    },
    onError: (e) => setDistError(e instanceof Error ? e.message : "Couldn't save that transfer — try again."),
  });

  const confirmTransfer = (direction: "distribute" | "return") => {
    if (!selected) return;
    const amount = Number(distAmountText);
    if (!Number.isFinite(amount) || amount <= 0) {
      setDistError("Enter an amount above ₹0.");
      return;
    }
    if (direction === "distribute" && amount > pool.freeCash) {
      setDistError(`Pool has only ${inr(Math.max(pool.freeCash, 0))} free — add capital to the pool first.`);
      return;
    }
    if (direction === "return" && amount > selected.availableCash) {
      setDistError(`Only ${inr(Math.max(selected.availableCash, 0))} can be returned from ${selected.label} — the rest of its value is locked in its open position or already moved.`);
      return;
    }
    setDistError(null);
    transfer.mutate({ potId: selected.id, amount, direction });
  };

  const openForm = (m: "deposit" | "withdraw") => {
    setMode(m);
    setAmountText("");
    setError(null);
  };

  const confirm = () => {
    if (!mode) return;
    const amount = Number(amountText);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter an amount above ₹0.");
      return;
    }
    if (mode === "withdraw" && amount > pool.freeCash) {
      setError(`Only ${inr(Math.max(pool.freeCash, 0))} is free in the pool — the rest is allocated across the pots and sleeves below.`);
      return;
    }
    setError(null);
    adjust.mutate({ amount, direction: mode });
  };

  const flowLabel = (f: PoolSummary["flows"][number]) => {
    if (f.counterparty) {
      const pot = `Pot ${f.counterparty.toUpperCase()}`;
      return f.direction === "withdraw" ? `To ${pot} −${inr(f.amount)}` : `From ${pot} +${inr(f.amount)}`;
    }
    return f.direction === "deposit" ? `Deposit +${inr(f.amount)}` : `Withdrawal −${inr(f.amount)}`;
  };

  return (
    <section aria-label="Main pool" className="mb-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-base font-bold">Main Pool</h2>
        <span className="rounded-full bg-[#0e7a3d]/15 px-2 py-0.5 text-[11px] font-bold text-[#0e7a3d]">ALL CAPITAL</span>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
        Every pot and strategy sleeve below is funded from this pool — this card is the only place capital moves. Add capital here, distribute it to any pot or sleeve, and bring cash back with Return to pool.
      </p>
      <p className="mt-3 text-sm font-medium text-[var(--dim)]">Total pool value</p>
      <p className="mt-1 text-4xl font-extrabold tabular-nums tracking-tight">{inr(pool.totalValue)}</p>
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm tabular-nums">
        <p>
          <span className="text-[var(--dim)]">Allocated: </span>
          <span className="font-semibold">{inr(pool.allocated)}</span>
          <span className="text-[var(--dim)]"> across all pots &amp; sleeves</span>
        </p>
        <p>
          <span className="text-[var(--dim)]">Free cash: </span>
          <span className="font-semibold">{inr(pool.freeCash)}</span>
        </p>
      </div>

      {mode === null ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            aria-label="Add capital to the Main Pool"
            onClick={() => openForm("deposit")}
            className="rounded-full border border-[#0e7a3d] px-3.5 py-1.5 text-sm font-semibold text-[#0e7a3d]"
          >
            Add capital
          </button>
          <button
            type="button"
            aria-label="Withdraw capital from the Main Pool"
            onClick={() => openForm("withdraw")}
            className="rounded-full border border-[var(--border)] px-3.5 py-1.5 text-sm font-semibold text-[var(--text)]"
          >
            Withdraw capital
          </button>
        </div>
      ) : (
        <div className="mt-3">
          <label className="text-sm font-medium" htmlFor="pool-capital-amount">
            {mode === "deposit" ? "Add to Main Pool" : "Withdraw from Main Pool"} (₹)
          </label>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <input
              {...FIELDS.adjustPoolCapital.amount}
              id="pool-capital-amount"
              inputMode="decimal"
              placeholder="e.g. 5000"
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              className="w-36 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm tabular-nums text-[var(--text)]"
            />
            <button
              type="button"
              aria-label={`Confirm ${mode === "deposit" ? "deposit into" : "withdrawal from"} the Main Pool`}
              onClick={confirm}
              disabled={adjust.isPending}
              className="rounded-full bg-[var(--text)] px-4 py-2 text-sm font-semibold text-[var(--bg)] disabled:opacity-50"
            >
              {adjust.isPending ? "Saving…" : "Confirm"}
            </button>
            <button
              type="button"
              aria-label="Cancel Main Pool capital adjustment"
              onClick={() => { setMode(null); setError(null); }}
              disabled={adjust.isPending}
              className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--text)] disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
          {mode === "withdraw" && (
            <p className="mt-1.5 text-[11px] text-[var(--dim)]">
              Up to {inr(Math.max(pool.freeCash, 0))} can be withdrawn — only the pool&rsquo;s free cash; money allocated to pots and sleeves stays put.
            </p>
          )}
          {error && (
            <p role="alert" className="mt-2 rounded-lg border border-[#c62f2f]/40 bg-[#c62f2f]/10 px-3 py-2 text-sm text-[#c62f2f]">
              {error}
            </p>
          )}
        </div>
      )}

      {/* Distribute: pool ↔ any pot or sleeve, from this card only */}
      {selected && (
        <div className="mt-4 border-t border-[var(--border)] pt-3">
          <p className="text-sm font-bold">Distribute capital</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--dim)]">
            Pool free cash: {inr(Math.max(pool.freeCash, 0))} · {selected.label} available to return: {inr(Math.max(selected.availableCash, 0))}
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <div>
              <label className="text-xs font-medium text-[var(--dim)]" htmlFor="pool-distribute-pot">Pot / sleeve</label>
              <select
                id="pool-distribute-pot"
                aria-label="Choose a pot or sleeve to distribute to or return from"
                value={selected.id}
                onChange={(e) => { setSelectedPot(e.target.value); setDistError(null); }}
                className="mt-1 block rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm font-medium text-[var(--text)]"
              >
                {potOptions.map((o) => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-[var(--dim)]" htmlFor="pool-distribute-amount">Amount (₹)</label>
              <input
                {...FIELDS.transferCapital.amount}
                id="pool-distribute-amount"
                inputMode="decimal"
                placeholder="e.g. 5000"
                value={distAmountText}
                onChange={(e) => setDistAmountText(e.target.value)}
                className="mt-1 block w-36 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm tabular-nums text-[var(--text)]"
              />
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              type="button"
              aria-label={`Distribute to ${selected.label}`}
              onClick={() => confirmTransfer("distribute")}
              disabled={transfer.isPending}
              className="rounded-full border border-[#0e7a3d] px-3.5 py-1.5 text-sm font-semibold text-[#0e7a3d] disabled:opacity-50"
            >
              {transfer.isPending ? "Saving…" : "Distribute to pot"}
            </button>
            <button
              type="button"
              aria-label={`Return capital from ${selected.label} to the Main Pool`}
              onClick={() => confirmTransfer("return")}
              disabled={transfer.isPending}
              className="rounded-full border border-[var(--border)] px-3.5 py-1.5 text-sm font-semibold text-[var(--text)] disabled:opacity-50"
            >
              {transfer.isPending ? "Saving…" : "Return to pool"}
            </button>
          </div>
          {distError && (
            <p role="alert" className="mt-2 rounded-lg border border-[#c62f2f]/40 bg-[#c62f2f]/10 px-3 py-2 text-sm text-[#c62f2f]">
              {distError}
            </p>
          )}
        </div>
      )}

      <button
        type="button"
        aria-expanded={showFlows}
        aria-label="Capital history for the Main Pool"
        onClick={() => setShowFlows((v) => !v)}
        className="mt-3 text-xs font-semibold text-[var(--dim)]"
      >
        {showFlows ? "▾" : "▸"} Pool history ({pool.flows.length})
      </button>
      {showFlows && (
        pool.flows.length > 0 ? (
          <ul className="mt-1.5 space-y-1 text-sm tabular-nums">
            {pool.flows.map((f) => (
              <li key={f.id} className="flex items-baseline justify-between gap-3">
                <span className="text-[var(--dim)]">{istTime(Date.parse(f.createdAt))}</span>
                <span className="font-semibold" style={{ color: f.direction === "deposit" ? "#0e7a3d" : "#c62f2f" }}>
                  {flowLabel(f)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 text-xs text-[var(--dim)]">No pool deposits, withdrawals or transfers yet.</p>
        )
      )}
    </section>
  );
}

// ── Live Deployment — ₹1,00,000 · 26 Nov 2026 ────────────────────────────
// ₹1,00,000 split equally across the 21 strategies whose signal fired on
// 26 Nov 2026 = ₹4,761.90 per sleeve. Ten sleeves hold live paper positions
// (six options trades + four futures proxies, seeded server-side); the
// other eleven are armed cash sleeves whose intraday engine enters only if
// the signal triggers. Sleeve order follows the deployment list.
const DEPLOYMENT_POTS = [
  "d18", "d30", "d20", "d19", "d24", "d28", "d5", "d7", "d4", "d8",
  "d1", "d2", "d3", "d9", "d10", "d11", "d12", "d13", "d14", "d17", "d16",
];

const DEPLOYMENT_ARMED: Array<{ pot: string; label: string; name: string }> = [
  { pot: "d1", label: "D1", name: "Opening Range Breakout" },
  { pot: "d2", label: "D2", name: "VWAP Reversal" },
  { pot: "d3", label: "D3", name: "VWAP Trend Following" },
  { pot: "d9", label: "D9", name: "CPR Breakout" },
  { pot: "d10", label: "D10", name: "First Hour Breakout" },
  { pot: "d11", label: "D11", name: "ATM Momentum Buying" },
  { pot: "d12", label: "D12", name: "OTM Momentum Buying" },
  { pot: "d13", label: "D13", name: "ATM Breakout Buying" },
  { pot: "d14", label: "D14", name: "Volatility Expansion Buying" },
  { pot: "d17", label: "D17", name: "Time-Based Momentum Buying" },
  { pot: "d16", label: "D16", name: "Trend-Based Option Buying" },
];

const ARMED_STATUS = "Armed — intraday engine running; enters only if its signal triggers today; untriggered sleeves stay in cash";

function SleeveBadge({ label }: { label: string }) {
  return (
    <span className="rounded-full bg-[#b7791f]/15 px-2 py-0.5 text-[11px] font-bold text-[#b7791f]">SLEEVE {label} · NIFTY · LIVE DEPLOYMENT</span>
  );
}

// Four-leg credit structure (Iron Condor sleeves D18/D30, Iron Butterfly D19).
function DeployCondorCard({ position, label }: { position: Position; label: string }) {
  const trade = position.trade;
  const snap = position.snapshot;
  const pnlPositive = (snap?.netPnl ?? 0) >= 0;
  const toStopBuffer = snap ? snap.netPnl - trade.stopPnl : null;
  const expiryLabel = fmtExpiry(trade.expiry);
  const legs = [
    { label: "SELL", strike: trade.sellStrike, optionType: "CE", entry: trade.sellEntry, current: snap?.sellCurrent, isSell: true },
    { label: "BUY", strike: trade.buyStrike, optionType: "CE", entry: trade.buyEntry, current: snap?.buyCurrent, isSell: false },
    { label: "SELL", strike: trade.leg3Strike ?? 0, optionType: trade.leg3Type ?? "PE", entry: trade.leg3Entry ?? 0, current: snap?.leg3Current, isSell: true },
    { label: "BUY", strike: trade.leg4Strike ?? 0, optionType: trade.leg4Type ?? "PE", entry: trade.leg4Entry ?? 0, current: snap?.leg4Current, isSell: false },
  ];
  return (
    <>
      <section aria-label={`Live profit and loss — ${trade.strategy}, sleeve ${label}`} className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="text-base font-bold">{trade.strategy}</h3>
          <span className="rounded-full bg-[#0e7a3d]/15 px-2 py-0.5 text-[11px] font-bold text-[#0e7a3d]">● OPEN</span>
          <SleeveBadge label={label} />
        </div>
        {snap ? (
          <>
            <p className="mt-3 text-sm font-medium text-[var(--dim)]">Net P&L now</p>
            <p className="mt-1 text-5xl font-extrabold tabular-nums tracking-tight" style={{ color: pnlPositive ? "#0e7a3d" : "#c62f2f" }}>
              {signedInr(snap.netPnl)}
            </p>
            <p className="mt-1 text-sm tabular-nums text-[var(--dim)]">
              {snap.netPnlPct >= 0 ? "+" : ""}{snap.netPnlPct.toFixed(2)}% of sleeve {inr(trade.capital, 2)} · {chargesNote(snap, trade.costs)}
            </p>
            <div className="mt-4 grid grid-cols-3 gap-3">
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">NIFTY spot</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{spotFmt(snap.spot)}</p>
                {snap.prevClose != null && (
                  <p className="text-[11px] tabular-nums" style={{ color: snap.spot >= snap.prevClose ? "#0e7a3d" : "#c62f2f" }}>
                    {snap.spot >= snap.prevClose ? "▲" : "▼"} {Math.abs(snap.spot - snap.prevClose).toFixed(2)} today
                  </p>
                )}
              </div>
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">Cost to close now</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{num(snap.spreadValue)} pts</p>
                <p className="text-[11px] tabular-nums text-[var(--dim)]">Entry credit {num(trade.netCreditPts)} pts · both wings</p>
              </div>
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">Breakevens</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{trade.breakeven.toLocaleString("en-IN")} · {(trade.breakeven2 ?? 0).toLocaleString("en-IN")}</p>
                <p className="text-[11px] tabular-nums text-[var(--dim)]">
                  {snap.spot >= trade.breakeven && snap.spot <= (trade.breakeven2 ?? Infinity)
                    ? "Spot inside the profit zone"
                    : "Spot outside the profit zone"}
                </p>
              </div>
            </div>
            <ResearchGauge snap={snap} min={trade.stopPnl} max={trade.maxProfit ?? 0} maxLabel={`Max ${signedInr(trade.maxProfit ?? 0)}`} stopLabel={`Stop-loss ${inr(trade.stopPnl)}`} />
            <div className="mt-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              <p className="rounded-xl border border-[var(--border)] px-3 py-2.5">
                <span className="font-semibold text-[var(--text)]">No profit target</span>{" "}
                <span className="text-[var(--dim)]">— held to expiry on {fmtExpiry(trade.expiry)}; it exits early only if the stop-loss is hit.</span>
              </p>
              <p className="rounded-xl border border-[var(--border)] px-3 py-2.5">
                {toStopBuffer != null && toStopBuffer > 0 ? (
                  <><span className="font-semibold text-[var(--text)]">{inr(toStopBuffer)} buffer</span> <span className="text-[var(--dim)]">above the stop-loss ({inr(trade.stopPnl)} · cost to close ≈ {num(trade.stopSpread, 1)} pts).</span></>
                ) : (
                  <><span className="font-semibold text-[#c62f2f]">Stop-loss zone</span> <span className="text-[var(--dim)]">— the monitor will exit this trade at the stop-loss.</span></>
                )}
              </p>
            </div>
            <ChargesBreakdown snap={snap} />
            <p className="mt-3 text-[11px] leading-relaxed text-[var(--dim)]">
              NIFTY: Yahoo Finance (^NSEI), quote at {istQuote(snap.quoteTime)} — feed may be delayed. Leg prices: Black-Scholes modelled, sigma = India VIX{snap.vix != null ? <> ({snap.vix.toFixed(2)}, live)</> : ""}, r 6.5%, expiry {fmtExpiryShort(trade.expiry)} — not live option-chain prices.
            </p>
          </>
        ) : (
          <p className="mt-3 text-sm text-[var(--dim)]">Waiting for the first live valuation — tap Refresh.</p>
        )}
      </section>

      <section aria-label={`Trade details — ${trade.strategy}, sleeve ${label}`} className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="text-base font-bold">Today · {fmtDay(trade.tradeDate)}</h3>
        <p className="text-xs text-[var(--dim)]">
          Entered ~{fmtEntered(trade.enteredAt)} IST{trade.entrySpot != null && <> · Entry spot ~{trade.entrySpot.toLocaleString("en-IN")}</>} · Sleeve capital {inr(trade.capital, 2)} · Live Deployment — separate from Pots A–H
        </p>
        <div className="mt-1 divide-y divide-[var(--border)]">
          {legs.map((leg, i) => (
            <ResearchLegRow key={i} label={leg.label} strike={leg.strike} optionType={leg.optionType} expiryLabel={expiryLabel} entry={leg.entry} current={leg.current} isSell={leg.isSell} qty={trade.lotSize} />
          ))}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-[var(--border)] pt-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-[var(--dim)]">Net credit received</dt>
            <dd className="font-semibold tabular-nums">{num(trade.netCreditPts)} pts · {inr(trade.netCreditRs)}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--dim)]">Max profit</dt>
            <dd className="font-semibold tabular-nums text-[#0e7a3d]">{trade.maxProfit == null ? "—" : signedInr(trade.maxProfit)}</dd>
          </div>
          <div><dt className="text-xs text-[var(--dim)]">Max loss</dt><dd className="font-semibold tabular-nums text-[#c62f2f]">{inr(-trade.maxLoss)}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">Target exit</dt><dd className="font-medium">None — holds to expiry</dd></div>
          <div>
            <dt className="text-xs text-[var(--dim)]">Stop-loss exit</dt>
            <dd className="font-medium tabular-nums">P&L ≤ {inr(trade.stopPnl)} (cost to close ≈ {num(trade.stopSpread, 1)} pts)</dd>
          </div>
          <div><dt className="text-xs text-[var(--dim)]">Otherwise</dt><dd className="font-medium">Held to expiry — {fmtExpiry(trade.expiry)}</dd></div>
        </dl>
        {trade.note && (
          <p className="mt-3 rounded-lg bg-[var(--bg)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">{trade.note}</p>
        )}
      </section>
    </>
  );
}

// Two-leg debit spread (Bull Call Spread sleeve D20, OI + Price Action D28).
function DeployDebitCard({ position, label }: { position: Position; label: string }) {
  const trade = position.trade;
  const snap = position.snapshot;
  const pnlPositive = (snap?.netPnl ?? 0) >= 0;
  const toStopBuffer = snap ? snap.netPnl - trade.stopPnl : null;
  const expiryLabel = fmtExpiry(trade.expiry);
  return (
    <>
      <section aria-label={`Live profit and loss — ${trade.strategy}, sleeve ${label}`} className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="text-base font-bold">{trade.strategy}</h3>
          <span className="rounded-full bg-[#0e7a3d]/15 px-2 py-0.5 text-[11px] font-bold text-[#0e7a3d]">● OPEN</span>
          <SleeveBadge label={label} />
        </div>
        {snap ? (
          <>
            <p className="mt-3 text-sm font-medium text-[var(--dim)]">Net P&L now</p>
            <p className="mt-1 text-5xl font-extrabold tabular-nums tracking-tight" style={{ color: pnlPositive ? "#0e7a3d" : "#c62f2f" }}>
              {signedInr(snap.netPnl)}
            </p>
            <p className="mt-1 text-sm tabular-nums text-[var(--dim)]">
              {snap.netPnlPct >= 0 ? "+" : ""}{snap.netPnlPct.toFixed(2)}% of sleeve {inr(trade.capital, 2)} · {chargesNote(snap, trade.costs)}
            </p>
            <div className="mt-4 grid grid-cols-3 gap-3">
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">NIFTY spot</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{spotFmt(snap.spot)}</p>
                {snap.prevClose != null && (
                  <p className="text-[11px] tabular-nums" style={{ color: snap.spot >= snap.prevClose ? "#0e7a3d" : "#c62f2f" }}>
                    {snap.spot >= snap.prevClose ? "▲" : "▼"} {Math.abs(snap.spot - snap.prevClose).toFixed(2)} today
                  </p>
                )}
              </div>
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">Position value now</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{num(snap.spreadValue)} pts</p>
                <p className="text-[11px] tabular-nums text-[var(--dim)]">Entry debit {num(trade.netDebitPts ?? 0)} pts · bought − sold</p>
              </div>
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">Breakeven</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{trade.breakeven.toLocaleString("en-IN")}</p>
                <p className="text-[11px] tabular-nums text-[var(--dim)]">
                  {snap.spot >= trade.breakeven
                    ? `${Math.round(snap.spot - trade.breakeven).toLocaleString("en-IN")} pts cushion`
                    : `${Math.round(trade.breakeven - snap.spot).toLocaleString("en-IN")} pts to breakeven`}
                </p>
              </div>
            </div>
            <ResearchGauge snap={snap} min={trade.stopPnl} max={trade.maxProfit ?? 0} maxLabel={`Max ${signedInr(trade.maxProfit ?? 0)}`} stopLabel={`Stop-loss ${inr(trade.stopPnl)}`} />
            <div className="mt-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              <p className="rounded-xl border border-[var(--border)] px-3 py-2.5">
                <span className="font-semibold text-[var(--text)]">No fixed profit target</span>{" "}
                <span className="text-[var(--dim)]">— this sleeve exits at its stop-loss or at expiry on {fmtExpiry(trade.expiry)}.</span>
              </p>
              <p className="rounded-xl border border-[var(--border)] px-3 py-2.5">
                {toStopBuffer != null && toStopBuffer > 0 ? (
                  <><span className="font-semibold text-[var(--text)]">{inr(toStopBuffer)} buffer</span> <span className="text-[var(--dim)]">above the stop-loss ({inr(trade.stopPnl)} · position value ≈ {num(trade.stopSpread, 1)} pts).</span></>
                ) : (
                  <><span className="font-semibold text-[#c62f2f]">Stop-loss zone</span> <span className="text-[var(--dim)]">— the monitor will exit this trade at the stop-loss.</span></>
                )}
              </p>
            </div>
            <ChargesBreakdown snap={snap} />
            <p className="mt-3 text-[11px] leading-relaxed text-[var(--dim)]">
              NIFTY: Yahoo Finance (^NSEI), quote at {istQuote(snap.quoteTime)} — feed may be delayed. Leg prices: Black-Scholes modelled, sigma = India VIX{snap.vix != null ? <> ({snap.vix.toFixed(2)}, live)</> : ""}, r 6.5%, expiry {fmtExpiryShort(trade.expiry)} — not live option-chain prices.
            </p>
          </>
        ) : (
          <p className="mt-3 text-sm text-[var(--dim)]">Waiting for the first live valuation — tap Refresh.</p>
        )}
      </section>

      <section aria-label={`Trade details — ${trade.strategy}, sleeve ${label}`} className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="text-base font-bold">Today · {fmtDay(trade.tradeDate)}</h3>
        <p className="text-xs text-[var(--dim)]">
          Entered ~{fmtEntered(trade.enteredAt)} IST{trade.entrySpot != null && <> · Entry spot ~{trade.entrySpot.toLocaleString("en-IN")}</>} · Sleeve capital {inr(trade.capital, 2)} · Live Deployment — separate from Pots A–H
        </p>
        <div className="mt-1 divide-y divide-[var(--border)]">
          <ResearchLegRow label="BUY" strike={trade.buyStrike} optionType={trade.optionType} expiryLabel={expiryLabel} entry={trade.buyEntry} current={snap?.buyCurrent} isSell={false} qty={trade.lotSize} />
          <ResearchLegRow label="SELL" strike={trade.sellStrike} optionType={trade.optionType} expiryLabel={expiryLabel} entry={trade.sellEntry} current={snap?.sellCurrent} isSell qty={trade.lotSize} />
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-[var(--border)] pt-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-[var(--dim)]">Net debit paid</dt>
            <dd className="font-semibold tabular-nums">{num(trade.netDebitPts ?? 0)} pts · {inr(trade.netDebitRs ?? 0)}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--dim)]">Max profit</dt>
            <dd className="font-semibold tabular-nums text-[#0e7a3d]">{trade.maxProfit == null ? "—" : signedInr(trade.maxProfit)}</dd>
          </div>
          <div><dt className="text-xs text-[var(--dim)]">Max loss</dt><dd className="font-semibold tabular-nums text-[#c62f2f]">{inr(-trade.maxLoss)}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">Breakeven</dt><dd className="font-medium tabular-nums">{trade.breakeven.toLocaleString("en-IN")}</dd></div>
          <div>
            <dt className="text-xs text-[var(--dim)]">Stop-loss exit</dt>
            <dd className="font-medium tabular-nums">P&L ≤ {inr(trade.stopPnl)} (value ≈ {num(trade.stopSpread, 1)} pts)</dd>
          </div>
          <div><dt className="text-xs text-[var(--dim)]">Otherwise</dt><dd className="font-medium">Held to expiry — {fmtExpiry(trade.expiry)}</dd></div>
        </dl>
        {trade.note && (
          <p className="mt-3 rounded-lg bg-[var(--bg)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">{trade.note}</p>
        )}
      </section>
    </>
  );
}

// Calendar spread (sleeve D24) — no stop, held to the 1 Dec settlement.
function DeployCalendarCard({ position, label }: { position: Position; label: string }) {
  const trade = position.trade;
  const snap = position.snapshot;
  const pnlPositive = (snap?.netPnl ?? 0) >= 0;
  return (
    <>
      <section aria-label={`Live profit and loss — ${trade.strategy}, sleeve ${label}`} className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="text-base font-bold">{trade.strategy}</h3>
          <span className="rounded-full bg-[#0e7a3d]/15 px-2 py-0.5 text-[11px] font-bold text-[#0e7a3d]">● OPEN</span>
          <SleeveBadge label={label} />
        </div>
        {snap ? (
          <>
            <p className="mt-3 text-sm font-medium text-[var(--dim)]">Net P&L now</p>
            <p className="mt-1 text-5xl font-extrabold tabular-nums tracking-tight" style={{ color: pnlPositive ? "#0e7a3d" : "#c62f2f" }}>
              {signedInr(snap.netPnl)}
            </p>
            <p className="mt-1 text-sm tabular-nums text-[var(--dim)]">
              {snap.netPnlPct >= 0 ? "+" : ""}{snap.netPnlPct.toFixed(2)}% of sleeve {inr(trade.capital, 2)} · {chargesNote(snap, trade.costs)}
            </p>
            <div className="mt-4 grid grid-cols-3 gap-3">
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">NIFTY spot</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{spotFmt(snap.spot)}</p>
                {snap.prevClose != null && (
                  <p className="text-[11px] tabular-nums" style={{ color: snap.spot >= snap.prevClose ? "#0e7a3d" : "#c62f2f" }}>
                    {snap.spot >= snap.prevClose ? "▲" : "▼"} {Math.abs(snap.spot - snap.prevClose).toFixed(2)} today
                  </p>
                )}
              </div>
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">Position value now</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">{num(snap.spreadValue)} pts</p>
                <p className="text-[11px] tabular-nums text-[var(--dim)]">Entry debit {num(trade.netDebitPts ?? 0)} pts · far leg − near leg</p>
              </div>
              <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
                <p className="text-[11px] font-medium text-[var(--dim)]">Stop-loss</p>
                <p className="text-base font-bold tabular-nums sm:text-lg">None</p>
                <p className="text-[11px] tabular-nums text-[var(--dim)]">Held to 1 Dec settlement</p>
              </div>
            </div>
            <ResearchGauge snap={snap} min={-trade.maxLoss} max={Math.max(trade.maxLoss, snap.netPnl)} maxLabel="Max profit —" stopLabel={`Max loss ${inr(-trade.maxLoss)}`} />
            <div className="mt-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              <p className="rounded-xl border border-[var(--border)] px-3 py-2.5">
                <span className="font-semibold text-[var(--text)]">No stop — held to 1 Dec settlement</span>{" "}
                <span className="text-[var(--dim)]">— like the Pot G calendar, this sleeve is closed when the sold leg expires on {fmtExpiry(trade.sellExpiry ?? trade.expiry)}.</span>
              </p>
              <p className="rounded-xl border border-[var(--border)] px-3 py-2.5">
                <span className="font-semibold text-[var(--text)]">Max loss {inr(trade.maxLoss)}</span>{" "}
                <span className="text-[var(--dim)]">— the debit paid plus charges, fixed at entry; there is no earlier exit level on this sleeve.</span>
              </p>
            </div>
            <ChargesBreakdown snap={snap} />
            <p className="mt-3 text-[11px] leading-relaxed text-[var(--dim)]">
              NIFTY: Yahoo Finance (^NSEI), quote at {istQuote(snap.quoteTime)} — feed may be delayed. Leg prices: Black-Scholes modelled, sigma = India VIX{snap.vix != null ? <> ({snap.vix.toFixed(2)}, live)</> : ""}, r 6.5%, buy leg expiry {fmtExpiryShort(trade.expiry)} · sell leg expiry {fmtExpiryShort(trade.sellExpiry ?? trade.expiry)} — each leg priced to its own expiry, not live option-chain prices.
            </p>
          </>
        ) : (
          <p className="mt-3 text-sm text-[var(--dim)]">Waiting for the first live valuation — tap Refresh.</p>
        )}
      </section>

      <section aria-label={`Trade details — ${trade.strategy}, sleeve ${label}`} className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="text-base font-bold">Today · {fmtDay(trade.tradeDate)}</h3>
        <p className="text-xs text-[var(--dim)]">
          Entered ~{fmtEntered(trade.enteredAt)} IST{trade.entrySpot != null && <> · Entry spot ~{trade.entrySpot.toLocaleString("en-IN")}</>} · Sleeve capital {inr(trade.capital, 2)} · Live Deployment — separate from Pots A–H
        </p>
        <div className="mt-1 divide-y divide-[var(--border)]">
          <ResearchLegRow label="SELL" strike={trade.sellStrike} optionType={trade.optionType} expiryLabel={fmtExpiry(trade.sellExpiry ?? trade.expiry)} entry={trade.sellEntry} current={snap?.sellCurrent} isSell qty={trade.lotSize} />
          <ResearchLegRow label="BUY" strike={trade.buyStrike} optionType={trade.optionType} expiryLabel={fmtExpiry(trade.expiry)} entry={trade.buyEntry} current={snap?.buyCurrent} isSell={false} qty={trade.lotSize} />
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-[var(--border)] pt-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-[var(--dim)]">Net debit paid</dt>
            <dd className="font-semibold tabular-nums">{num(trade.netDebitPts ?? 0)} pts · {inr(trade.netDebitRs ?? 0)}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--dim)]">Max profit</dt>
            <dd className="font-semibold tabular-nums text-[#0e7a3d]">—</dd>
          </div>
          <div><dt className="text-xs text-[var(--dim)]">Max loss</dt><dd className="font-semibold tabular-nums text-[#c62f2f]">{inr(-trade.maxLoss)}</dd></div>
          <div>
            <dt className="text-xs text-[var(--dim)]">Stop-loss exit</dt>
            <dd className="font-medium">None — no stop on this sleeve</dd>
          </div>
          <div><dt className="text-xs text-[var(--dim)]">Otherwise</dt><dd className="font-medium">Closed at the sold leg's expiry — {fmtExpiry(trade.sellExpiry ?? trade.expiry)}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">Strike</dt><dd className="font-medium tabular-nums">{trade.buyStrike.toLocaleString("en-IN")} CE, both legs</dd></div>
        </dl>
      </section>
    </>
  );
}

// Futures-proxy position (sleeves D5, D7, D4, D8) — P&L is the NIFTY move
// in points × 65 minus ₹240 estimated charges; no option legs, no margin.
function DeployFuturesCard({ position, label }: { position: Position; label: string }) {
  const trade = position.trade;
  const snap = position.snapshot;
  const pnlPositive = (snap?.netPnl ?? 0) >= 0;
  return (
    <section aria-label={`Live profit and loss — ${trade.strategy}, sleeve ${label}`} className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-base font-bold">{trade.strategy}</h3>
        <span className="rounded-full bg-[#0e7a3d]/15 px-2 py-0.5 text-[11px] font-bold text-[#0e7a3d]">● OPEN</span>
        <SleeveBadge label={label} />
      </div>
      <p className="mt-2 text-xs font-medium text-[var(--dim)]">Futures proxy — P&L in points × 65; no margin modelled; max loss uncapped</p>
      {snap ? (
        <>
          <p className="mt-3 text-sm font-medium text-[var(--dim)]">Net P&L now</p>
          <p className="mt-1 text-5xl font-extrabold tabular-nums tracking-tight" style={{ color: pnlPositive ? "#0e7a3d" : "#c62f2f" }}>
            {signedInr(snap.netPnl)}
          </p>
          <p className="mt-1 text-sm tabular-nums text-[var(--dim)]">
            {snap.netPnlPct >= 0 ? "+" : ""}{snap.netPnlPct.toFixed(2)}% of sleeve {inr(trade.capital, 2)} · {chargesNote(snap, trade.costs)}
          </p>
          <div className="mt-4 grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
              <p className="text-[11px] font-medium text-[var(--dim)]">NIFTY spot</p>
              <p className="text-base font-bold tabular-nums sm:text-lg">{spotFmt(snap.spot)}</p>
              {snap.prevClose != null && (
                <p className="text-[11px] tabular-nums" style={{ color: snap.spot >= snap.prevClose ? "#0e7a3d" : "#c62f2f" }}>
                  {snap.spot >= snap.prevClose ? "▲" : "▼"} {Math.abs(snap.spot - snap.prevClose).toFixed(2)} today
                </p>
              )}
            </div>
            <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
              <p className="text-[11px] font-medium text-[var(--dim)]">Entry spot</p>
              <p className="text-base font-bold tabular-nums sm:text-lg">{trade.entrySpot != null ? spotFmt(trade.entrySpot) : "—"}</p>
              <p className="text-[11px] tabular-nums text-[var(--dim)]">Entered ~{fmtEntered(trade.enteredAt)} IST · {fmtDayShort(trade.tradeDate)}</p>
            </div>
            <div className="rounded-xl bg-[var(--bg)] px-3 py-2.5">
              <p className="text-[11px] font-medium text-[var(--dim)]">Move since entry</p>
              <p className="text-base font-bold tabular-nums sm:text-lg" style={{ color: snap.spreadValue >= 0 ? "#0e7a3d" : "#c62f2f" }}>
                {snap.spreadValue >= 0 ? "+" : "−"}{num(Math.abs(snap.spreadValue))} pts
              </p>
              <p className="text-[11px] tabular-nums text-[var(--dim)]">× 65 = {signedInr(snap.spreadValue * trade.lotSize)} before charges</p>
            </div>
          </div>
          {trade.exitRule && (
            <p className="mt-4 rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm">
              <span className="font-semibold text-[var(--text)]">Exit rule: </span>
              <span className="text-[var(--dim)]">{trade.exitRule}</span>
            </p>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-[var(--dim)]">
            NIFTY: Yahoo Finance (^NSEI), quote at {istQuote(snap.quoteTime)} — feed may be delayed. P&L = (NIFTY − {trade.entrySpot != null ? spotFmt(trade.entrySpot) : "entry spot"}) × 65 − {inr(trade.costs)} estimated charges. A points proxy for the strategy's futures form — no margin is modelled and the loss is uncapped, exactly as in the backtest.
          </p>
        </>
      ) : (
        <p className="mt-3 text-sm text-[var(--dim)]">Waiting for the first live valuation — tap Refresh.</p>
      )}
    </section>
  );
}

// Armed cash sleeve — funded at ₹4,761.90, no position until its intraday
// signal triggers.
function DeployArmedCard({ label, name, cashValue }: { label: string; name: string; cashValue?: number }) {
  return (
    <section aria-label={`Sleeve ${label} — armed, in cash`} className="mt-4 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-base font-bold">{name}</h3>
        <span className="rounded-full bg-[var(--border)] px-2 py-0.5 text-[11px] font-bold text-[var(--dim)]">ARMED</span>
        <SleeveBadge label={label} />
      </div>
      <p className="mt-3 text-2xl font-extrabold tabular-nums tracking-tight">{inr(cashValue ?? 4761.9, 2)} <span className="text-sm font-semibold text-[var(--dim)]">in cash — no position yet</span></p>
      <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{ARMED_STATUS}</p>
      <p className="mt-2 text-[11px] text-[var(--dim)]">NIFTY · sleeve capital ₹4,761.90 · Live Deployment — separate from Pots A–H.</p>
    </section>
  );
}

function DeploySettledCard({ t, label }: { t: Trade; label: string }) {
  const pnl = t.finalPnl ?? 0;
  const isFutures = t.spreadKind === "futuresproxy";
  const isCondor = t.spreadKind === "condor";
  const move = isFutures && t.exitSpot != null && t.entrySpot != null ? t.exitSpot - t.entrySpot : null;
  return (
    <section aria-label={`Settled deployment trade — ${t.strategy}, sleeve ${label}`} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[var(--text)]">{fmtDay(t.tradeDate)} · {t.strategy} · Sleeve {label}</p>
          <p className="mt-0.5 text-xs text-[var(--dim)]">Settled · NIFTY {t.exitSpot != null ? spotFmt(t.exitSpot) : "—"}</p>
        </div>
        <div className="text-right">
          <p className="text-lg font-bold tabular-nums" style={{ color: pnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>{signedInr(pnl)}</p>
          <p className="text-xs tabular-nums text-[var(--dim)]">{t.finalPnlPct != null ? `${t.finalPnlPct.toFixed(2)}%` : ""} of {inr(t.capital, 2)}</p>
        </div>
      </div>
      {isFutures ? (
        <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-[var(--border)] pt-3 text-sm sm:grid-cols-4">
          <div><dt className="text-xs text-[var(--dim)]">Entry spot</dt><dd className="font-medium tabular-nums text-[var(--text)]">{t.entrySpot != null ? spotFmt(t.entrySpot) : "—"}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">Exit spot</dt><dd className="font-medium tabular-nums text-[var(--text)]">{t.exitSpot != null ? spotFmt(t.exitSpot) : "—"}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">Move</dt><dd className="font-medium tabular-nums text-[var(--text)]">{move != null ? `${move >= 0 ? "+" : "−"}${num(Math.abs(move))} pts` : "—"}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">Exit reason</dt><dd className="font-medium text-[var(--text)]">{t.exitReason === "close" ? "Squared off at close" : t.exitReason === "target" ? "Target hit" : t.exitReason === "stop-loss" ? "Stop-loss hit" : "—"}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">Capital after</dt><dd className="font-medium tabular-nums text-[var(--text)]">{t.capitalAfter != null ? inr(t.capitalAfter, 2) : "—"}</dd></div>
        </dl>
      ) : (
        <>
          <div className="mt-3 divide-y divide-[var(--border)] border-t border-[var(--border)]">
            <ResearchLegRow label="SELL" strike={t.sellStrike} optionType={t.optionType} expiryLabel={fmtExpiry(t.sellExpiry ?? t.expiry)} entry={t.sellEntry} current={t.sellExit} isSell qty={t.lotSize} />
            <ResearchLegRow label="BUY" strike={t.buyStrike} optionType={t.optionType} expiryLabel={fmtExpiry(t.expiry)} entry={t.buyEntry} current={t.buyExit} isSell={false} qty={t.lotSize} />
            {isCondor && t.leg3Strike != null && (
              <ResearchLegRow label="SELL" strike={t.leg3Strike} optionType={t.leg3Type ?? "PE"} expiryLabel={fmtExpiry(t.expiry)} entry={t.leg3Entry ?? 0} isSell qty={t.lotSize} />
            )}
            {isCondor && t.leg4Strike != null && (
              <ResearchLegRow label="BUY" strike={t.leg4Strike} optionType={t.leg4Type ?? "PE"} expiryLabel={fmtExpiry(t.expiry)} entry={t.leg4Entry ?? 0} isSell={false} qty={t.lotSize} />
            )}
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-[var(--border)] pt-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-[var(--dim)]">{isCondor ? "Net credit" : "Net debit"}</dt>
              <dd className="font-medium tabular-nums text-[var(--text)]">
                {isCondor ? `${num(t.netCreditPts)} pts · ${inr(t.netCreditRs)}` : `${num(t.netDebitPts ?? 0)} pts · ${inr(t.netDebitRs ?? 0)}`}
              </dd>
            </div>
            <div><dt className="text-xs text-[var(--dim)]">Exit reason</dt><dd className="font-medium text-[var(--text)]">{t.exitReason === "close" ? "Squared off at close" : t.exitReason === "target" ? "Target hit" : t.exitReason === "stop-loss" ? "Stop-loss hit" : "—"}</dd></div>
            <div><dt className="text-xs text-[var(--dim)]">Capital after</dt><dd className="font-medium tabular-nums text-[var(--text)]">{t.capitalAfter != null ? inr(t.capitalAfter, 2) : "—"}</dd></div>
            <div><dt className="text-xs text-[var(--dim)]">Max loss at entry</dt><dd className="font-medium tabular-nums text-[var(--text)]">{inr(t.maxLoss)}</dd></div>
          </dl>
        </>
      )}
    </section>
  );
}

export function App() {
  const live = useQuery({
    queryKey: ["dashboard-live"],
    queryFn: () => api.refreshValuation({}),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

  const data = live.data;
  const positions = data?.positions ?? [];
  const history = data?.history ?? [];

  const fetchedAts = positions.map((p) => p.snapshot?.fetchedAt ?? 0).filter((n) => n > 0);
  const lastFetched = fetchedAts.length > 0 ? Math.max(...fetchedAts) : null;
  const feedError = positions.map((p) => p.snapshot?.feedError).find((e) => e != null) ?? null;

  // Pots A–D (Bank Nifty) drive the original totals/sections, unchanged.
  // Pots E–H (research programme, NIFTY) get their own section and totals below.
  const mainPositions = positions.filter((p) => ["a", "b", "c", "d"].includes(p.trade.pot));
  const mainHistory = history.filter((t) => ["a", "b", "c", "d"].includes(t.pot));
  const researchPositions = positions.filter((p) => ["e", "f", "g", "h"].includes(p.trade.pot));
  const researchHistory = history.filter((t) => ["e", "f", "g", "h"].includes(t.pot));

  // Combined P&L across the Pots A–D trades: settled finals + live mark-to-model of open trades.
  const settledPnl = mainHistory.reduce((sum, t) => sum + (t.finalPnl ?? 0), 0);
  const openPnl = mainPositions.reduce((sum, p) => sum + (p.snapshot?.netPnl ?? 0), 0);
  const openValued = mainPositions.filter((p) => p.snapshot != null).length;
  const totalPnl = settledPnl + openPnl;
  const totalPositive = totalPnl >= 0;

  // Research programme totals (Pots E–H only).
  const rSettledPnl = researchHistory.reduce((sum, t) => sum + (t.finalPnl ?? 0), 0);
  const rOpenPnl = researchPositions.reduce((sum, p) => sum + (p.snapshot?.netPnl ?? 0), 0);
  const rTotalPnl = rSettledPnl + rOpenPnl;

  // Live Deployment totals (the 21 sleeves only — separate from Pots A–H
  // and from both Total P&L cards above).
  const deploymentPositions = positions.filter((p) => DEPLOYMENT_POTS.includes(p.trade.pot));
  const deploymentHistory = history.filter((t) => DEPLOYMENT_POTS.includes(t.pot));
  const dSettledPnl = deploymentHistory.reduce((sum, t) => sum + (t.finalPnl ?? 0), 0);
  const dOpenPnl = deploymentPositions.reduce((sum, p) => sum + (p.snapshot?.netPnl ?? 0), 0);
  const dTotalPnl = dSettledPnl + dOpenPnl;

  const allTrades: Trade[] = data ? [...positions.map((p) => p.trade), ...history] : [];
  const potGroups = ["a", "b", "c", "d"]
    .map((pot) => ({
      pot,
      trades: allTrades.filter((t) => t.pot === pot).sort((x, y) => x.id - y.id),
    }))
    .filter((g) => g.trades.length > 0);

  const potSummaries = data?.pots ?? [];
  const potSummary = (pot: string) => potSummaries.find((p) => p.pot === pot);

  // Header capital split across ALL pots (A–H plus every Live Deployment
  // sleeve), using one consistent definition so it always reconciles with
  // the Main Pool card: In trade = the total current value of every pot
  // that has an open position; Left = the total current value of every pot
  // with no open position, plus the pool's free cash. In trade + Left =
  // pool Allocated + Free cash = the pool total, exactly.
  const openPotIds = new Set(positions.map((p) => p.trade.pot));
  const inTrade = potSummaries.filter((p) => openPotIds.has(p.pot)).reduce((s, p) => s + p.currentValue, 0);
  const leftCash = potSummaries.filter((p) => !openPotIds.has(p.pot)).reduce((s, p) => s + p.currentValue, 0) + (data?.pool.freeCash ?? 0);

  // Pot/sleeve options for the Main Pool card's Distribute control, in
  // display order: Pots A–H first, then the Live Deployment sleeves.
  const potOptions: PotOption[] = ["a", "b", "c", "d", "e", "f", "g", "h", ...DEPLOYMENT_POTS]
    .map((id) => {
      const s = potSummary(id);
      if (!s) return null;
      let label: string;
      if (id.length === 1) {
        label = `Pot ${id.toUpperCase()}`;
      } else {
        const name = allTrades.find((t) => t.pot === id)?.strategy ?? DEPLOYMENT_ARMED.find((a) => a.pot === id)?.name;
        label = name ? `Sleeve ${id.toUpperCase()} — ${name}` : `Sleeve ${id.toUpperCase()}`;
      }
      return { id, label, availableCash: s.availableCash };
    })
    .filter((o): o is PotOption => o != null);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-3xl px-4 pb-10 pt-4">
        {/* Live index ticker strip — Bank Nifty, Nifty 50, Sensex from the same Yahoo feed as the valuations */}
        <div className="mb-3 grid grid-cols-3 gap-3" aria-label="Live index levels — Bank Nifty, Nifty 50 and Sensex">
          {["BANK NIFTY", "NIFTY 50", "SENSEX"].map((label, i) => (
            <IndexCell key={label} label={label} quote={data?.indices[i] ?? null} />
          ))}
        </div>

        {/* Main Pool — all capital lives here; pots and sleeves are funded from it */}
        {data && <MainPoolCard pool={data.pool} potOptions={potOptions} />}

        {/* Capital in trade vs left — every pot and sleeve, from current pot values, reconciling with the Main Pool total above */}
        {data && (
          <div className="mb-3 flex flex-wrap gap-x-8 gap-y-2" aria-label="Capital in trade and free cash across all pots">
            <div>
              <p className="text-[11px] font-bold tracking-wide text-[var(--dim)]">IN TRADE</p>
              <p className="text-2xl font-extrabold tabular-nums tracking-tight">{inr(inTrade)}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold tracking-wide text-[var(--dim)]">LEFT</p>
              <p className="text-2xl font-extrabold tabular-nums tracking-tight">{inr(leftCash)}</p>
            </div>
          </div>
        )}

        {/* Paper-only banner */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-[#b7791f]/40 bg-[#b7791f]/10 px-3 py-2.5">
          <span className="rounded-md bg-[#b7791f] px-2 py-0.5 text-[11px] font-bold tracking-wide text-white">PAPER TRADE</span>
          <p className="text-xs font-medium text-[var(--text)]">Simulated only — no real money, no broker connection. All premiums are modelled.</p>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold leading-tight">Bank Nifty — live positions</h1>
            <p className="text-xs text-[var(--dim)]">
              {lastFetched != null ? <>Last updated {istTime(lastFetched)} · auto-refreshes every 60s</> : live.isPending ? "Fetching live valuations…" : "Tap Refresh for live valuations"}
            </p>
          </div>
          <button
            type="button"
            aria-label="Refresh live valuation"
            onClick={() => live.refetch()}
            disabled={live.isFetching}
            className="shrink-0 rounded-full bg-[var(--text)] px-4 py-2 text-sm font-semibold text-[var(--bg)] disabled:opacity-50"
          >
            {live.isFetching ? "Refreshing…" : "↻ Refresh"}
          </button>
        </div>

        {/* TOTAL P&L — all trades, on top; individual trades follow beneath */}
        {data && (
          <section aria-label="Total profit or loss across all trades" className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-xs font-bold tracking-wide text-[var(--dim)]">TOTAL P&L — ALL TRADES</p>
            <p className="mt-1 text-5xl font-extrabold tabular-nums tracking-tight" style={{ color: totalPositive ? "#0e7a3d" : "#c62f2f" }}>
              {signedInr(totalPnl)}
            </p>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm tabular-nums">
              <p>
                <span className="text-[var(--dim)]">Settled: </span>
                <span className="font-semibold" style={{ color: settledPnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>{signedInr(settledPnl)}</span>
                <span className="text-[var(--dim)]"> · {mainHistory.length} trade{mainHistory.length === 1 ? "" : "s"} settled</span>
              </p>
              <p>
                <span className="text-[var(--dim)]">Open (live): </span>
                {openValued > 0 ? (
                  <span className="font-semibold" style={{ color: openPnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>{signedInr(openPnl)}</span>
                ) : (
                  <span className="font-semibold text-[var(--dim)]">—</span>
                )}
                <span className="text-[var(--dim)]"> · {mainPositions.length} trade{mainPositions.length === 1 ? "" : "s"} open</span>
              </p>
            </div>
            <p className="mt-2 text-[11px] text-[var(--dim)]">
              Settled finals plus the live mark-to-model P&L of every open trade — updates with each refresh.
            </p>
          </section>
        )}

        {live.isError && (
          <p role="alert" className="mt-3 rounded-xl border border-[#c62f2f]/40 bg-[#c62f2f]/10 px-3 py-2 text-sm text-[#c62f2f]">
            Couldn't load the live valuations. Check your connection and tap Refresh.
          </p>
        )}
        {feedError && (
          <p role="alert" className="mt-3 rounded-xl border border-[#c62f2f]/40 bg-[#c62f2f]/10 px-3 py-2 text-sm text-[#c62f2f]">
            Live feed unavailable right now — showing the last computed values. ({feedError})
          </p>
        )}

        {mainPositions.map((p) => (
          <OpenPosition key={p.trade.id} position={p} />
        ))}

        {mainPositions.length === 0 && !live.isPending && (
          <section className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-center">
            <p className="text-base font-semibold">No open paper positions right now</p>
            <p className="mt-1 text-sm text-[var(--dim)]">The latest trades have been settled — see the history and capital below.</p>
          </section>
        )}

        {live.isPending && !data && (
          <p className="mt-6 text-center text-sm text-[var(--dim)]">Loading live valuations…</p>
        )}

        {/* Capital: two separate pots */}
        {data && potGroups.length > 0 && (
          <section aria-label="Capital" className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h2 className="text-base font-bold">Capital</h2>
            <p className="mt-1 text-xs text-[var(--dim)]">Four separate pots — the call spreads (Pot B), the backspread (Pot C) and the diagonal (Pot D) each run on their own fresh ₹20,000 and do not draw on the put-spread chain (Pot A).</p>
            {potGroups.map((g, gi) => {
              const first = g.trades[0];
              const settled = g.trades.filter((t) => t.status === "settled");
              const openTrade = g.trades.find((t) => t.status === "open");
              const openSnap = openTrade ? positions.find((p) => p.trade.id === openTrade.id)?.snapshot ?? null : null;
              if (!first) return null;
              return (
                <div key={g.pot} className={gi > 0 ? "mt-4" : "mt-3"}>
                  <p className="text-xs font-semibold text-[var(--dim)]">{g.pot === "a" ? "Put-spread pot" : g.pot === "b" ? "Call-spread pot · fresh money" : g.pot === "c" ? "Backspread pot · fresh money" : "Diagonal pot · fresh money"}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    <span className="rounded-xl bg-[var(--bg)] px-3 py-2 font-bold tabular-nums">
                      {inr(first.capital)}
                      <span className="block text-[11px] font-medium text-[var(--dim)]">Start · {fmtDayShort(first.tradeDate)}</span>
                    </span>
                    {settled.map((t) => (
                      <Fragment key={t.id}>
                        <span aria-hidden className="text-[var(--dim)]">→</span>
                        <span className="rounded-xl bg-[var(--bg)] px-3 py-2 font-bold tabular-nums">
                          {t.capitalAfter != null ? inr(t.capitalAfter) : "—"}
                          <span className="block text-[11px] font-medium text-[var(--dim)]">After {fmtDayShort(t.tradeDate)} · {signedInr(t.finalPnl ?? 0)}</span>
                        </span>
                      </Fragment>
                    ))}
                    {openTrade && (
                      <>
                        <span aria-hidden className="text-[var(--dim)]">→</span>
                        {openSnap ? (
                          <span className="rounded-xl border-2 border-dashed border-[var(--border)] px-3 py-2 font-bold tabular-nums" style={{ color: openSnap.netPnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>
                            {inr(openTrade.capital + openSnap.netPnl)}
                            <span className="block text-[11px] font-medium text-[var(--dim)]">If exited now · live estimate</span>
                          </span>
                        ) : (
                          <span className="rounded-xl border-2 border-dashed border-[var(--border)] px-3 py-2 font-bold tabular-nums">
                            {inr(openTrade.capital)}
                            <span className="block text-[11px] font-medium text-[var(--dim)]">Open now</span>
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {/* RESEARCH PROGRAMME — ₹1,00,000 across Pots E–H, separate from Pots A–D */}
        {data && (
          <section aria-label="Research programme — one lakh rupees, four strategies" className="mt-8">
            <div className="border-t-2 border-[var(--border)] pt-5">
              <h2 className="text-xl font-bold leading-tight">Research Programme — ₹1,00,000</h2>
              <p className="mt-1 text-xs text-[var(--dim)]">
                4 strategies × ₹25,000 each · NIFTY · from the institutional F&O strategy research — only the strategies that passed the backtest feasibility and risk screening trade here. Separate from Pots A–D above; every premium is modelled.
              </p>
            </div>

            <section aria-label="Research programme total profit or loss" className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <p className="text-xs font-bold tracking-wide text-[var(--dim)]">RESEARCH TOTAL P&L — POTS E–H</p>
              <p className="mt-1 text-5xl font-extrabold tabular-nums tracking-tight" style={{ color: rTotalPnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>
                {signedInr(rTotalPnl)}
              </p>
              <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm tabular-nums">
                <p>
                  <span className="text-[var(--dim)]">Settled: </span>
                  <span className="font-semibold" style={{ color: rSettledPnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>{signedInr(rSettledPnl)}</span>
                  <span className="text-[var(--dim)]"> · {researchHistory.length} trade{researchHistory.length === 1 ? "" : "s"} settled</span>
                </p>
                <p>
                  <span className="text-[var(--dim)]">Open (live): </span>
                  <span className="font-semibold" style={{ color: rOpenPnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>{signedInr(rOpenPnl)}</span>
                  <span className="text-[var(--dim)]"> · {researchPositions.length} trade{researchPositions.length === 1 ? "" : "s"} open</span>
                </p>
              </div>
              <p className="mt-2 text-[11px] text-[var(--dim)]">
                ₹1,00,000 programme capital — Pots F and H hold ₹50,000 of it in cash, awaiting their entry rules below.
              </p>
            </section>

            {researchPositions.filter((p) => p.trade.pot === "e").map((p) => (
              <CondorPosition key={p.trade.id} position={p} />
            ))}
            {researchHistory.filter((t) => t.pot === "e").map((t) => (
              <div key={t.id} className="mt-4"><ResearchSettledCard t={t} /></div>
            ))}

            <AwaitingCard
              pot="F"
              strategy="Bull put credit spread"
              condition="Enters when NIFTY is above its 50DMA and modelled credit ≥ 25 pts — on 26 Nov credit was 22.2 pts, so no entry"
              cashValue={potSummary("f")?.currentValue}
            />

            {researchPositions.filter((p) => p.trade.pot === "g").map((p) => (
              <CalendarPosition key={p.trade.id} position={p} />
            ))}
            {researchHistory.filter((t) => t.pot === "g").map((t) => (
              <div key={t.id} className="mt-4"><ResearchSettledCard t={t} /></div>
            ))}

            <AwaitingCard
              pot="H"
              strategy="Bear put spread"
              condition="Enters when NIFTY closes below its 50DMA"
              cashValue={potSummary("h")?.currentValue}
            />
          </section>
        )}

        {/* LIVE DEPLOYMENT — ₹1,00,000 across the 21 strategies whose signal fired on 26 Nov 2026 */}
        {data && (
          <section aria-label="Live deployment — one lakh rupees, 21 signal-fired strategies" className="mt-8">
            <div className="border-t-2 border-[var(--border)] pt-5">
              <h2 className="text-xl font-bold leading-tight">Live Deployment — ₹1,00,000 · 26 Nov 2026</h2>
              <p className="mt-1 text-xs text-[var(--dim)]">
                ₹1,00,000 split across 21 signal-fired strategies · ₹4,761.90 per sleeve · Paper trades at live market prices (premiums Black-Scholes modelled at India VIX) · Entered Thu 26 Nov 2026
              </p>
            </div>

            <section aria-label="Live deployment total profit or loss" className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <p className="text-xs font-bold tracking-wide text-[var(--dim)]">LIVE DEPLOYMENT TOTAL P&L — 21 SLEEVES</p>
              <p className="mt-1 text-5xl font-extrabold tabular-nums tracking-tight" style={{ color: dTotalPnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>
                {signedInr(dTotalPnl)}
              </p>
              <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm tabular-nums">
                <p>
                  <span className="text-[var(--dim)]">Settled: </span>
                  <span className="font-semibold" style={{ color: dSettledPnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>{signedInr(dSettledPnl)}</span>
                  <span className="text-[var(--dim)]"> · {deploymentHistory.length} trade{deploymentHistory.length === 1 ? "" : "s"} settled</span>
                </p>
                <p>
                  <span className="text-[var(--dim)]">Open (live): </span>
                  <span className="font-semibold" style={{ color: dOpenPnl >= 0 ? "#0e7a3d" : "#c62f2f" }}>{signedInr(dOpenPnl)}</span>
                  <span className="text-[var(--dim)]"> · {deploymentPositions.length} position{deploymentPositions.length === 1 ? "" : "s"} open</span>
                </p>
              </div>
              <p className="mt-2 text-[11px] text-[var(--dim)]">
                The 21 sleeves only — separate from Pots A–H and from both Total P&L cards above. The other 11 sleeves are armed in cash below and join this total only if their intraday signal triggers.
              </p>
            </section>

            {DEPLOYMENT_POTS.map((pot) => {
              const label = pot.toUpperCase();
              const sleevePositions = deploymentPositions.filter((p) => p.trade.pot === pot);
              const sleeveSettled = deploymentHistory.filter((t) => t.pot === pot);
              const armed = DEPLOYMENT_ARMED.find((a) => a.pot === pot);
              if (sleevePositions.length === 0 && sleeveSettled.length === 0 && !armed) return null;
              return (
                <Fragment key={pot}>
                  {sleevePositions.map((p) =>
                    p.trade.spreadKind === "condor" ? (
                      <DeployCondorCard key={p.trade.id} position={p} label={label} />
                    ) : p.trade.spreadKind === "calendar" ? (
                      <DeployCalendarCard key={p.trade.id} position={p} label={label} />
                    ) : p.trade.spreadKind === "futuresproxy" ? (
                      <DeployFuturesCard key={p.trade.id} position={p} label={label} />
                    ) : (
                      <DeployDebitCard key={p.trade.id} position={p} label={label} />
                    ),
                  )}
                  {sleeveSettled.map((t) => (
                    <div key={t.id} className="mt-4"><DeploySettledCard t={t} label={label} /></div>
                  ))}
                  {sleevePositions.length === 0 && sleeveSettled.length === 0 && armed && (
                    <DeployArmedCard label={armed.label} name={armed.name} cashValue={potSummary(pot)?.currentValue} />
                  )}
                </Fragment>
              );
            })}
          </section>
        )}

        {/* History */}
        {mainHistory.length > 0 && (
          <div className="mt-6">
            <h2 className="text-base font-bold">Settled trades</h2>
            <div className="mt-3 space-y-3">
              {mainHistory.map((t) => <SettledCard key={t.id} t={t} />)}
            </div>
          </div>
        )}

        {/* 30-STRATEGY RESEARCH PROGRAMME — ₹74,028 research allocation, no capital deployed */}
        <section aria-label="30-strategy research programme" className="mt-8">
          <div className="border-t-2 border-[var(--border)] pt-5">
            <h2 className="text-xl font-bold leading-tight">30-Strategy Research Programme — ₹74,028</h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
              Theoretical equal allocation ₹2,467.60 per strategy · Research &amp; backtesting stage — no capital deployed yet · This is the same ₹74,028 shown as &lsquo;Left&rsquo; above (Pots B, F, H) viewed as a research allocation; those pots keep running under their own rules.
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
              Backtested results are 5-year tests (Nov 2021–Nov 2026) on real NIFTY/BANKNIFTY daily data with Black-Scholes modelled premiums at India VIX and real Zerodha-style costs. Strategies needing intraday or open-interest data are marked not validated — no results are claimed for them.
            </p>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {STRATEGY_RESEARCH.map((s) => (
              <StrategyResearchCard key={s.n} s={s} />
            ))}
          </div>
        </section>

        <footer className="mt-8 border-t border-[var(--border)] pt-3 text-[11px] leading-relaxed text-[var(--dim)]">
          Paper trading only — simulated positions, no real orders, no broker connection, no real money at risk. Every option premium on this page is Black-Scholes modelled (IV 13.5%, r 6.5%) from the Bank Nifty index level, calibrated from each trade's entry legs — never a live option-chain price. Bank Nifty spot via Yahoo Finance (^NSEBANK), which may be delayed. The external monitors make the official exit decisions and record each settlement here, per trade. Research Programme (Pots E–H): NIFTY positions are modelled the same way from the NIFTY index (^NSEI) with sigma taken live from India VIX (^INDIAVIX), r 6.5% — also modelled, never live option-chain prices.
        </footer>
      </main>
    </div>
  );
}
