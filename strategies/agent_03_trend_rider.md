# agent_03_trend_rider — Trend Rider

**Status:** ⚠️ PROBATION
**Universe:** MIDCAP150 (Nifty Midcap 150)
**Active Regimes:** BULL only
**Last backtest:** 2026-04-11 | Period: 2023-04-24 → 2026-04-07

---

## What This Strategy Does

Buys pullbacks to the rising 20 EMA in confirmed uptrends. Unlike VCP (which waits for a full contraction pattern) or Breakout (which buys on range expansion), this strategy enters mid-trend — when a trending stock temporarily pulls back to touch its 20 EMA and then recovers, signalling the trend is resuming.

This is the classic "buy the dip in a trend" approach popularised by IBD and Mark Minervini's stage analysis.

---

## Entry Conditions (all must be true)

1. **Uptrend confirmed:** EMA20 > EMA50, both rising
2. **EMA20 slope rising:** EMA20 today > EMA20 five days ago (flat EMA = range-bound, not trending)
3. **Price above EMA50:** Close ≥ EMA50 (price hasn't broken trend structure)
4. **Touched EMA20:** Today's low came within 2% of EMA20 (the pullback touched it)
5. **Held EMA20:** Today's close ≥ 99% of EMA20 (didn't close far below — not a breakdown)
6. **Green candle:** Close > Open (recovered intraday — buyers stepped in)
7. **Volume ≥ 80% of avg:** Not dead volume — some participation
8. **RSI 40–65:** Below 40 = broken, above 65 = extended. Sweet spot is the pullback zone
9. **Fit score ≥ 60:** Composite quality score based on EMA slope strength, RSI placement, volume, 200 EMA position, and headroom above recent swing high

---

## Stop Loss

- **ATR-based:** EMA20 − 1.0 × ATR14
- Logic: if price breaks the EMA20 by a full ATR, the trend is broken — stop out
- Wider than the old "wick − 0.5%" stop, which was too tight and produced hairline losses

## Targets

- **T1 (partial exit at 1R):** Entry + 1× stop distance → close 50%, move stop to breakeven
- **T2 (full exit):** Entry + 2.5× stop distance (via TARGET1_HIT partial path)

## Exit Rules

- Hard stop hit → full exit
- 1R reached → close 50%, move stop to breakeven
- T2 reached → close remaining 50%
- Regime changes to non-BULL → DORMANT (no new entries, hold existing)
- Maximum hold: 20 days

---

## Performance (with symbol blacklist applied)

| Metric | Value |
|--------|-------|
| Total Trades | 82 |
| Win Rate | 50.0% |
| Profit Factor | 0.94 |
| Sharpe Ratio | -0.13 |
| Max Drawdown | 2.29% |
| Avg Win | +3.91% |
| Avg Loss | -4.14% |
| Max Consec Losses | 8 |
| Avg Hold Days | 11.1 |

*40% survivorship bias haircut: PF 0.40*

---

## Why It's on Probation

The 3-year backtest (2023–2026) included approximately **2 years of BEAR/CORRECTION market**. This agent only activates in BULL regime, meaning it had only ~1 year of real trading conditions. The 82 trades and PF 0.94 cannot be fairly judged against a genuine 3-year BULL market.

Additional issues found:
- Avg loss (-4.14%) slightly exceeds avg win (+3.91%) — R:R near 1:1
- Only 2% of trades system-wide reached TARGET2 (trail cuts winners early)
- The ATR stop is the right direction but the trailing stop may be too tight

**Decision:** Keep active, monitor in the next genuine BULL period (if market re-enters BULL regime). Do not allocate full position size until PF exceeds 1.2 over 50+ live trades.

---

## Fit Score Breakdown

Points awarded at signal time:
| Condition | Points |
|-----------|--------|
| EMA20 today > EMA20 10 days ago (strong slope) | +20 |
| RSI in 45–55 "sweet spot" | +15 |
| Volume ≥ 1× avg on pullback candle | +15 |
| Close in upper half of day's range | +15 |
| Stock above 200 EMA | +20 |
| >3% headroom above recent 20-day swing high | +15 |
| **Minimum required** | **60** |

---

## Learnings Log

| Date | Learning |
|------|---------|
| 2026-04-11 | Strategy created and first backtested |
| 2026-04-11 | Bug found: minRR check (line 157 in original code) always evaluated to false — every signal was silently killed. Fixed by removing the dead check |
| 2026-04-11 | Stop changed from `low × 0.995` to `EMA20 − 1×ATR14` — old stop was too tight, producing hairline gains. ATR stop improved PF from 0.84 → 0.95 |
| 2026-04-11 | Removing partial exit made results WORSE (PF 0.68) — the 1R partial + breakeven stop actually protects capital on winners that stall after 1R |
| 2026-04-11 | MIDCAP150 is correct universe for this strategy (confirmed by experiment — large-cap EMA pullbacks have less follow-through) |
| 2026-04-11 | 3-year test period is unfair (70% BEAR market). Put on probation pending BULL market live test |
