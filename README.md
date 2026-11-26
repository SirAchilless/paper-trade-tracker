# Paper Trade Tracker

A paper-trading tracker for defined-risk index option spreads (Bank Nifty and
Nifty), built as a Muse app. It tracks multiple capital "pots", marks open
positions to a Black-Scholes model fed by live index quotes, applies itemised
Zerodha-style charges, and manages capital through a single Main Pool that
funds every pot and strategy sleeve.

## What's inside

- `client/` — React + TypeScript front end (dashboard, pot cards, pool card,
  live index ticker, research-programme sections).
- `server/` — server actions (`getdashboard`, `refreshvaluation`,
  `settletrade`, `adjustcapital`, pool distribute/return) and the data schema.
- `drizzle/` — SQLite migrations: trades, valuation snapshots, index quotes,
  capital flows.
- `DATA-PLAN.md` — the data model and valuation design notes.

## Notes

- All option premiums in the app are **Black-Scholes modelled** (IV from India
  VIX for Nifty, calibrated IV for Bank Nifty), not live option-chain prices.
  This is a paper-trading / research tool — it places no real trades.
- This repository holds the app **source code only**. The live app's database
  (trade history and snapshots) is not included.
- The app runs on the Muse runtime; this source is published for reference
  and version history.

## How to use the app

The working app lives in **Muse** — open **Paper Trade Tracker** from the
sidebar. That is the live version: it holds your pots, positions and history,
and refreshes from live index quotes. Nothing needs to be installed from this
repository to use it.

What you can do in the app:

- **Index ticker (top):** live Bank Nifty, Nifty 50 and Sensex levels with the
  day change and quote time. A "—" means that feed failed on the last refresh.
- **Total P&L card:** settled profit/loss plus the live running P&L of every
  open position, combined.
- **In trade / Left:** how much of the pool is currently in open positions vs
  sitting in cash, across every pot and sleeve. The two always add up to the
  Total pool.
- **Refresh valuation:** re-fetches the index levels and re-marks every open
  position to the Black-Scholes model, net of itemised charges.
- **Pot cards (A–H and the deployment sleeves):** each pot's capital, its open
  position with live P&L, target / stop-loss markers, and its settled history.

## Managing capital (the Main Pool)

All capital control is on the **Main Pool** card at the top:

- **Add capital** — put new money into the pool.
- **Withdraw capital** — take money out, up to the pool's free cash.
- **Distribute to pot** — move free cash from the pool into any pot or sleeve.
- **Return to pool** — move a pot's free cash back into the pool.

Every move is recorded in the pool's flow history, and distributions never
change a trade's recorded P&L.

## Running the source on your own system

This is a Muse app (a TypeScript "space"): a React client, server actions and
a SQLite database managed by the Muse runtime. The GitHub copy is the full
source, published for reference, backup and version history — it is **not** a
standalone installer, and the live database is not included, so a local copy
starts empty and does not include the `@hatch/space-sdk` runtime package the
server actions are built on.

To explore or adapt the code locally:

1. Install [Bun](https://bun.sh) 1.3+ (the project pins `bun@1.3.10`).
2. Download the source: `git clone https://github.com/SirAchilless/paper-trade-tracker.git`
   or download and unzip the ZIP from the
   [latest release](https://github.com/SirAchilless/paper-trade-tracker/releases).
3. `cd paper-trade-tracker && bun install`
4. Type-check: `bun run typecheck`. Build: `bun run build` (bundles the server
   actions and the client).

## Configuration

There are no environment variables or settings files — the behaviour is set
in the app and in `server/src/actions.ts`:

- **Capital and pots** are configured from the app itself, through the Main
  Pool controls above.
- **Bank Nifty implied volatility** is the constant `SIGMA = 0.135` (13.5%)
  near the top of `server/src/actions.ts`; the risk-free rate used by the
  model is 6.5%. Nifty positions instead use the live India VIX as sigma.
- **Charges** follow the Zerodha model computed in the same file: brokerage
  ₹20 per order, STT 0.15% on sell-side premium, NSE exchange charges
  0.03553%, SEBI ₹10 per crore, stamp duty 0.003% on buy-side premium, and
  GST 18% on brokerage + exchange + SEBI charges.
- **Market data** comes from Yahoo Finance quotes (`^NSEBANK`, `^NSEI`,
  `^INDIAVIX`, `^BSESN`) fetched server-side when you refresh.

