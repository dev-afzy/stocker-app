# agent_07_oversold — Oversold Bouncer

**Status:** ⚠️ NEEDS FIX
**Universe:** NIFTY100
**Active Regimes:** CORRECTION, HIGH_VOL
**Last backtest:** 2026-04-11 | Period: 2023-01-01 → 2026-04-07

---

## What This Strategy Does

Buys confirmed reversals from oversold conditions. Rather than entering on the oversold candle itself (catching a falling knife), it requires a **two-day confirmation pattern**:
- **Day 1 (Setup):** Stock is oversold (RSI < 30–35), hits major support with a high-volume hammer candle
- **Day 2 (Confirmation):** Green candle, closes above Day 1 close, RSI turning up

This avoids entering too early on stocks that keep falling. It waits for evidence that sellers are exhausted and buyers have actually stepped in.

Activated in CORRECTION and HIGH_VOL regimes — these are conditions when oversold bounces are most likely.

---

## Entry Conditions (all must be true)

**Day 1 (Setup day — yesterday):**
1. **RSI oversold:** RSI(14) < 30 (Nifty50 stocks) or < 25 (other Nifty100 stocks)
2. **Volume spike:** Yesterday's volume ≥ 1.5× 20-day average (capitulation/panic selling)
3. **At major support:** Yesterday's close within 3% of the lowest close in last 20 days
4. **Hammer candle:** Lower wick ≥ 35% of total day range (buyers rejected the low)
5. **Support tested before:** Support level has been touched ≥ 1 time in prior 20 days
6. **No falling knife:** Last swing low must NOT be lower than the prior swing low (higher-lows structure required)

**Day 2 (Confirmation day — today):**
1. **Green candle:** Close > Open
2. **Recovering:** Today's close > Yesterday's close
3. **RSI turning up:** Today's RSI > Yesterday's RSI

---

## Stop Loss

- **Wider of:** ATR-based stop (entry − 1.5 × ATR14) OR support-based stop (support level − 3%)
- Maximum risk: 5% of entry price (if stop requires more than 5%, skip trade)

## Targets

- **T1 (partial exit at 1R):** Entry + 2.0× stop distance
- **T2 (full exit):** Entry + 4.0× stop distance (mean-reversion bounces can go far)

## Exit Rules

- Hard stop hit → full exit
- T1 reached → close 50%, move stop to breakeven
- T2 reached → close remaining 50%
- ATR trailing stop (2.0× ATR14) activates after min hold (3 days)

---

## Performance (with symbol blacklist applied)

| Metric | Value |
|--------|-------|
| Total Trades | 4 |
| Win Rate | 75.0% |
| Profit Factor | 0.30 |
| Sharpe Ratio | -0.63 |
| Max Drawdown | 0.49% |
| Avg Win | +0.98% |
| Avg Loss | **-9.79%** |
| Max Consec Losses | 1 |
| Avg Hold Days | 6.0 |

---

## Why It Needs Fixing

**4 trades in 3 years is statistically meaningless.** The signal fires extremely rarely because all conditions must align simultaneously.

The one big loss (-9.79%) reveals the deeper problem: **NIFTY100 stocks don't bounce cleanly from support.** Large caps with fundamental problems (regulatory, governance, sector headwinds) can gap down through support repeatedly. The two-day confirmation helps but doesn't fully solve this.

**Root problems:**
1. Signal fires too rarely — the conditions are too strict for NIFTY100
2. The -9.79% loss suggests a gap-down through stop on a large-cap stock
3. The Indian market spent most of 2024–2026 in BEAR/CORRECTION — oversold bounces rarely work in sustained downtrends (stocks bounce and then continue lower)

**Potential fixes to explore:**
- Test on a broader universe (NIFTY500) where more distressed but fundamentally sound stocks exist
- Lower support touch requirement to 0 (remove it — too restrictive)
- Require stock to be above its 200 DMA (structural support, not just recent lows)
- Add sector filter — avoid financial sector stocks for oversold bounces (gap risk)

---

## Learnings Log

| Date | Learning |
|------|---------|
| 2026-04-11 | Two-day confirmation pattern added — previous single-day entry was catching falling knives |
| 2026-04-11 | maxRSI default in code changed to 30, but DB stores 35 — DB value always wins at runtime |
| 2026-04-11 | Activated in HIGH_VOL regime (was CORRECTION only) — still only 4 trades, problem is signal frequency |
| 2026-04-11 | Midcap150 test gave only 1 trade — oversold bounces need institutional support floors, midcap doesn't have them |
| 2026-04-11 | 4-trade sample is too small to evaluate. Needs either more permissive entry or broader universe |
| 2026-04-11 | Single -9.79% loss destroyed the PF. Gap risk in NIFTY100 large-caps is real — consider adding pre-earnings blackout or sector exclusions |
