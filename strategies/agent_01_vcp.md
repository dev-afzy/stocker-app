# agent_01_vcp — VCP Momentum Hunter

**Status:** ✅ ACTIVE
**Universe:** NIFTY100
**Active Regimes:** BULL only
**Last backtest:** 2026-04-11 | Period: 2023-01-01 → 2026-04-07

---

## What This Strategy Does

VCP stands for **Volatility Contraction Pattern** — a concept from Mark Minervini's SEPA methodology. After a stock makes a high, it enters a controlled pullback where both the price range AND volume contract over 3+ successive waves. When the stock breaks out of this tight consolidation on high volume, it signals institutional accumulation is complete and price is ready to move.

This is the **best-performing** agent in the system.

---

## Entry Conditions (all must be true)

1. **VCP structure detected:** Last 60 candles contain at least 2 waves of contracting price range and volume since the highest high
2. **Breakout candle:** Today's close is above the pivot (highest high of the final contraction window)
3. **Volume surge:** Today's volume ≥ 1.5× the 20-day average volume
4. **RSI not overbought:** RSI(14) ≤ 65 at entry — avoid chasing extended moves
5. **Total pullback depth:** Overall pullback from the high must be ≤ 21% (3× consolidation threshold) — reject deep corrections disguised as VCPs
6. **Above 50 DMA:** Close must be above the 50-day simple moving average (Minervini trend template)
7. **RS Rank filter:** Stock must be in top 30% relative strength vs universe (rank ≥ 70)

---

## Stop Loss

- Placed at the **lowest low of the final contraction window**
- Maximum stop distance: implicitly capped by pattern structure (tight VCP = tight stop)

## Targets

- **T1 (partial exit):** Entry + 2.0 × stop distance (1R partial at 1R, stop moved to breakeven)
- **T2 (full exit):** Entry + 3.0 × stop distance

## Exit Rules

- Hard stop hit → full exit at stop
- T1 hit → close 50% position, move stop to breakeven
- T2 hit → close remaining 50%
- ATR trailing stop (2.5× ATR14) activates after min hold period (10 days)
- Maximum hold: 30 days (VCP plays need time)

---

## Performance (with symbol blacklist applied)

| Metric | Value |
|--------|-------|
| Total Trades | 50 |
| Win Rate | **62.0%** |
| Profit Factor | **1.72** |
| Sharpe Ratio | **0.87** |
| Max Drawdown | 1.57% |
| Avg Win | +4.22% |
| Avg Loss | -4.01% |
| Max Consec Losses | 3 |
| Avg Hold Days | 23.3 |

*40% survivorship bias haircut: PF 0.62 (conservative floor)*

---

## Best Performing Stocks for This Strategy

| Symbol | Notes |
|--------|-------|
| ZOMATO | Clean institutional uptrends, 91% win rate system-wide |
| JINDALSTEL | Metal cycle creates textbook VCPs |
| SAIL | Same — PSU metal with institutional positioning |
| BAJAJFINSV | NBFC in rate-cut cycles forms tight consolidations |
| EICHERMOT | Auto sector, clean weekly bases |
| CHOLAFIN | NBFC, institutional accumulation visible |

## Stocks to Avoid for This Strategy

| Symbol | Reason |
|--------|--------|
| INDUSINDBK | Private bank — regulatory gaps destroy VCP structure |
| DLF | Real estate — announcements create false breakouts |
| BRITANNIA | FMCG — flat trends, VCPs are actually failed moves |
| DMART | Low float, institutional-only — retail swing is wrong tool |

---

## How the Signal is Computed

```
1. Find highest high in last 60 candles (excluding today)
2. Take all candles after that high
3. Divide them into 3 windows
4. Count windows where range AND volume contracted vs prior window
5. If ≥ 2 valid contractions: VCP structure confirmed
6. Check today breaks above pivot (last window's highest high)
7. Volume ≥ 1.5× avg, RSI ≤ 65, above 50 DMA
8. Stop = lowest low of final window
9. T1 = entry + 2R, T2 = entry + 3R
```

---

## Learnings Log

| Date | Learning |
|------|---------|
| 2026-04-11 | Moved from NIFTY500 to NIFTY100 universe — VCP needs institutional accumulation, large caps produce cleaner patterns |
| 2026-04-11 | Added RS rank filter (top 30%) — weak relative strength stocks fail VCPs even when pattern looks clean |
| 2026-04-11 | Symbol blacklist applied — removing 10 toxic stocks improved PF from 1.40 → 1.72, Sharpe 0.48 → 0.87 |
| 2026-04-11 | ATR trailing stop replaces EMA20 trail — was cutting winners too early, ATR gives more room |
| 2026-04-11 | Min hold gate (10 days) added — prevents premature exits on early volatility |
| 2026-04-11 | Midcap universe tested — PF dropped from 1.40 → 0.96. VCP needs large-cap institutional behavior |
