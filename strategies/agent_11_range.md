# agent_11_range — Range Trader

**Status:** ❌ RETIRED (DORMANT)
**Universe:** N/A
**Active Regimes:** None
**Retired:** 2026-04-11

---

## What This Strategy Did

Attempted to buy near the support of established trading ranges and sell near resistance. Identified stocks that have bounced between defined price levels multiple times and entered when price returned to the lower support zone.

---

## Why It Was Retired

**Performance was structurally negative** across all parameter configurations:

| Metric | Value |
|--------|-------|
| Total Trades (all runs) | 983 |
| Win Rate | 37.7% |
| Profit Factor | 0.68 |
| Net P&L | -₹1,51,462 |

**Root cause:** NSE large-cap stocks do not exhibit sustained range-bound behavior compatible with systematic trading. Ranges are frequently broken by:
- Earnings surprises
- FII/DII large order flows
- Sector-wide macro moves (rate decisions, commodity prices)
- Index rebalancing

The 37.7% win rate with PF 0.68 means the strategy was losing consistently even after multiple attempts to fix parameters (loosening zone tolerance, reducing minimum touches, adding volume confirmation, adding RSI filter).

**Final verdict:** Range trading may work on options (where you can sell premium) but is structurally wrong for directional equity swing trading on NSE.

---

## Learnings Log

| Date | Learning |
|------|---------|
| 2026-04-11 | Multiple parameter adjustments (zone tolerance 1.5%→2%, min touches 4→3, age 7d→5d) — no material improvement |
| 2026-04-11 | Volume and RSI filters added — no improvement |
| 2026-04-11 | Retired — range trading doesn't work systematically on NSE large-cap equities |
| 2026-04-11 | Replaced conceptually by agent_03_trend_rider (pullback-to-EMA in a trend is a better version of the same idea) |
