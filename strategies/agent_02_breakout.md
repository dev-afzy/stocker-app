# agent_02_breakout — Breakout Chaser

**Status:** ✅ ACTIVE
**Universe:** NIFTY100
**Active Regimes:** BULL only
**Last backtest:** 2026-04-11 | Period: 2023-01-01 → 2026-04-07

---

## What This Strategy Does

Buys stocks that break out of a tight, short-term consolidation base (5 days) on high volume. The logic is simpler than VCP — no multi-week pattern needed. A stock that compresses into a tight range for 5 days and then explodes upward with volume is likely breaking out of a distribution/accumulation inflection point.

Works best at early-stage breakouts before the stock becomes widely followed. Entry must be close to the pivot — no chasing extended moves.

---

## Entry Conditions (all must be true)

1. **Tight base:** Last 5 candles (excluding today) have a high-low range ≤ 6% of the high
2. **Breakout:** Today's close is above the 5-day base high (the pivot)
3. **No chasing:** Entry price is within 0.8% of the pivot — if already extended, skip
4. **Volume confirmation:** Today's volume ≥ 1.8× 20-day average volume
5. **RSI not overbought:** RSI(14) ≤ 60 at entry
6. **Stop distance cap:** Maximum 4.5% from entry — wide stops mean messy patterns

---

## Stop Loss

- Placed at the **lowest low of the 5-day base** (below support, not just below entry)

## Targets

- **T1 (partial exit):** Entry + 2.5 × stop distance (1R partial at 1R, breakeven stop)
- **T2 (full exit):** Entry + 3.75 × stop distance (T1 × 1.5)

## Exit Rules

- Hard stop hit → full exit
- T1 hit → close 50% position, stop moved to breakeven
- T2 hit → close remaining 50%
- ATR trailing stop (2.0× ATR14) activates after min hold (5 days)
- Maximum hold: agent default

---

## Performance (with symbol blacklist applied)

| Metric | Value |
|--------|-------|
| Total Trades | 32 |
| Win Rate | **65.6%** |
| Profit Factor | **1.82** |
| Sharpe Ratio | **0.65** |
| Max Drawdown | 0.62% |
| Avg Win | +2.54% |
| Avg Loss | -2.67% |
| Max Consec Losses | 3 |
| Avg Hold Days | 13.2 |

*40% survivorship bias haircut: PF 0.62 (conservative floor)*

---

## Key Characteristic

Avg loss (-2.67%) slightly exceeds avg win (+2.54%) — this strategy survives on its **high win rate (65.6%)**, not on R:R. It needs to keep winning often to stay profitable. A bad streak of 5–6 losses could flip it negative. Monitor win rate closely in live trading.

---

## Best Performing Stocks for This Strategy

| Symbol | Notes |
|--------|-------|
| UNIONBANK | PSU bank breakouts are clean and follow through |
| JSWSTEEL | Metal breakouts on commodity cycle runs |
| HINDALCO | Same — aluminium cycle breakouts |
| HEROMOTOCO | Auto sector, quarterly result-driven breakouts |
| BAJAJFINSV | NBFC breakouts in rate-cut cycles |

## Stocks to Avoid for This Strategy

| Symbol | Reason |
|--------|--------|
| DLF / GODREJPROP | Real estate breakouts are news-driven, often reverse |
| VBL / BRITANNIA | FMCG rarely sustains 5-day tight bases — too slow |
| CONCOR | Logistics — breakout volume spikes are often one-day events |
| HDFCLIFE | Insurance — range-bound, breakouts fail quickly |

---

## How the Signal is Computed

```
1. Take last 5 candles before today as the "base"
2. Compute base range = (highest high - lowest low) / highest high
3. If range > 6%: base too loose, skip
4. Check today's close > base high (breakout above pivot)
5. Check today's close within 0.8% of pivot (not extended)
6. Volume ≥ 1.8× 20-day average
7. RSI ≤ 60 (not overbought)
8. Stop = base lowest low, max stop distance = 4.5%
9. T1 = entry + 2.5R, T2 = entry + 3.75R
```

---

## Learnings Log

| Date | Learning |
|------|---------|
| 2026-04-11 | Symbol blacklist improved PF from 1.29 → 1.82, Sharpe 0.33 → 0.65 |
| 2026-04-11 | NIFTY100 outperforms NIFTY500 and MIDCAP150 for this strategy — cleaner base structures |
| 2026-04-11 | Strategy relies on win rate (65.6%), not R:R. Avg loss slightly exceeds avg win. High win rate must be maintained |
| 2026-04-11 | ATR trail multiplier set to 2.0 (tighter than VCP's 2.5) — breakout trades need tighter management |
| 2026-04-11 | Min hold gate 5 days prevents stop-outs on healthy consolidation after breakout |
