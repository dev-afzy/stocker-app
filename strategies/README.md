# STOCKER — Strategy Library

Living documentation for all trading agents. Updated after every backtest cycle.

**Last updated:** 2026-04-11
**Backtest period used:** 2023-01-01 → 2026-04-07 (3 years, includes 2024–2026 BEAR market)

---

## Agent Status Overview

| Agent | Strategy | Status | Universe | Regime | PF (raw) | Sharpe |
|-------|----------|--------|----------|--------|----------|--------|
| [agent_01_vcp](./agent_01_vcp.md) | VCP Momentum Hunter | ✅ ACTIVE | NIFTY100 | BULL | **1.72** | **0.87** |
| [agent_02_breakout](./agent_02_breakout.md) | Breakout Chaser | ✅ ACTIVE | NIFTY100 | BULL | **1.82** | **0.65** |
| [agent_03_trend_rider](./agent_03_trend_rider.md) | Trend Rider | ⚠️ PROBATION | MIDCAP150 | BULL | 0.94 | -0.13 |
| [agent_07_oversold](./agent_07_oversold.md) | Oversold Bouncer | ⚠️ NEEDS FIX | NIFTY100 | CORRECTION / HIGH_VOL | 0.30 | -0.63 |
| [agent_11_range](./agent_11_range.md) | Range Trader | ❌ RETIRED | — | RANGE_BOUND | 0.68 | — |

---

## Global Rules (apply to ALL agents)

### Symbol Blacklist
These stocks are banned across all agents — they have demonstrated structural incompatibility with momentum/breakout strategies:

| Symbol | Why Banned | Backtest Loss |
|--------|-----------|---------------|
| INDUSINDBK | Private bank — governance risk, gap-down prone | -₹1,56,838 |
| VBL | FMCG — slow-moving, persistent false breakouts | -₹1,30,121 |
| DLF | Real estate — event-driven, no clean patterns | -₹1,10,044 |
| NHPC | PSU utility — policy-driven, 12% win rate | -₹76,874 |
| DMART | Retail — illiquid breakouts, low float | -₹87,371 |
| BRITANNIA | FMCG — flat trends, no momentum | -₹97,579 |
| DIVISLAB | Pharma — choppy after news cycles | -₹69,568 |
| HDFCLIFE | Insurance — structural range-bound behavior | -₹71,088 |
| GODREJPROP | Real estate — same sector issues as DLF | -₹69,758 |
| CONCOR | Logistics — slow trends, big stops | -₹69,431 |

### Preferred Stocks (proven performers)

| Symbol | Win% | Avg P&L% | Why It Works |
|--------|------|---------|-------------|
| ZOMATO | 91% | +9.44% | Strong institutional trend, high momentum |
| JINDALSTEL | 85% | +3.56% | Metal cycle trends cleanly |
| SAIL | 84% | +4.74% | PSU metal, follows commodity cycle |
| UNIONBANK | 66% | +3.67% | PSU bank, clean breakout structures |
| BAJAJFINSV | 66% | +2.59% | NBFC, follows financial cycle |
| JSWSTEEL | 72% | +2.77% | Metal cycle momentum |
| HINDALCO | 68% | +2.60% | Aluminium cycle |

### Sector Guidance
- ✅ **Metals & Mining** — cyclical, trend clearly, high win rates
- ✅ **NBFCs & Lending** — follow rate cycles, good breakout structures
- ✅ **New-age tech** (Zomato, Nykaa) — high momentum, institutional driven
- ✅ **Auto & Auto ancillary** — Eicher, Cholafin, Hero — clean trends
- ❌ **Real estate** — DLF, Godrej Prop — event-driven, avoid
- ❌ **FMCG** — Britannia, VBL — defensive, range-bound, no momentum
- ❌ **Insurance** — HDFCLIFE — illiquid swings, no pattern clarity
- ❌ **PSU utilities** — NHPC, NTPC (low momentum)

---

## Exit Reason Analysis (2023–2026, all agents)

| Exit Type | Count | % | Implication |
|-----------|-------|---|-------------|
| EXPIRED (time limit hit) | 1,853 | 32% | Trades held max days but never reached target |
| TRAILING_STOP | 1,720 | 29% | Trail cut position before target |
| STOPPED_OUT (hard stop) | 955 | 16% | Full loss |
| TIME_STOP | 675 | 12% | Agent-level time limit |
| GAP_DOWN_STOP | 432 | 7% | Overnight gap through stop |
| **TARGET2_HIT** | **128** | **2%** | Full target reached |
| ATR_TRAILING_STOP | 95 | 2% | — |

**Key insight:** Only 2% of trades hit TARGET2 (the full planned target). 44% exit via time limits. This is the single biggest area for improvement — holding good trades longer.

---

## How to Update This Document

After every backtest cycle, update:
1. The Status Overview table with latest PF and Sharpe
2. The Symbol Blacklist — add new consistently losing symbols
3. The Preferred Stocks table — add new proven performers
4. The individual strategy files with latest learnings
