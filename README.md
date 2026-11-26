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
