---
SPRINT CONTRACT -- Nifty 500 Universe Expansion for agent_02_breakout -- 2026-04-10
Status: READY

## What We Are Building

Expanding the backtest symbol universe from Nifty 100 to Nifty 500 for `agent_02_breakout` only. This adds approximately 400 midcap/smallcap NSE symbols to `groww.ts`, fetches 1080 days of daily candles for them, introduces a per-agent `universe` parameter so the runner loads the correct symbol list, and applies a lower liquidity threshold (20d avg turnover > 50 Cr) for midcap stocks. All other agents continue using Nifty 100.

---

## Acceptance Criteria

### Symbol List (AC1-AC3)

1. **AC1** — `groww.ts` exports a new constant `NIFTY500_EXTRA_SYMBOLS: string[]` containing approximately 400 NSE trading symbols that are in the Nifty 500 index but NOT in the existing `NIFTY100_SYMBOLS` array. No duplicates between the two arrays.

2. **AC2** — `groww.ts` exports a derived constant `NIFTY500_SYMBOLS: string[]` that is `[...NIFTY100_SYMBOLS, ...NIFTY500_EXTRA_SYMBOLS]`. This is the combined universe (~500 symbols).

3. **AC3** — Running `npx tsx -e "import { NIFTY500_SYMBOLS, NIFTY100_SYMBOLS, NIFTY500_EXTRA_SYMBOLS } from './server/groww.js'; console.log(NIFTY500_SYMBOLS.length, NIFTY100_SYMBOLS.length, NIFTY500_EXTRA_SYMBOLS.length); console.log(new Set(NIFTY500_SYMBOLS).size === NIFTY500_SYMBOLS.length)"` prints counts of approximately 500, 100, 400 and `true` (no duplicates).

### Candle Fetch (AC4-AC6)

4. **AC4** — `fetchCandles.ts` accepts a new CLI flag `--universe NIFTY500_EXTRA` that fetches candles only for the ~400 new symbols (not the full 500 — Nifty 100 candles are already fetched). The default remains `NIFTY100`.

5. **AC5** — The fetch command for the new symbols is:
   ```bash
   npx tsx server/scripts/fetchCandles.ts --universe NIFTY500_EXTRA --days 1080
   ```
   This is a one-time operation. Estimated duration: 40-60 minutes at 10 req/s throttle (400 symbols x ~8 seconds each including rate-limit pauses).

6. **AC6** — After the fetch completes, `backtest_candles` collection contains candle data for at least 350 of the ~400 new symbols (some may fail the API call or have insufficient history — that is acceptable). The completion summary log line reports total symbols fetched and failures.

### Liquidity Filter (AC7-AC8)

7. **AC7** — `fetchCandles.ts` uses a tiered liquidity filter:
   - Nifty 100 symbols (existing): 20d avg turnover > 100 Cr (unchanged)
   - Nifty 500 extra symbols: 20d avg turnover > 50 Cr

   The threshold is determined by checking whether the symbol is in `NIFTY100_SYMBOLS`. This is the only change to the liquidity filter — delivery% is still not available from Groww and remains unfiltered.

8. **AC8** — Symbols that fail the liquidity filter are logged as `SKIPPED — 20d avg turnover < X Cr` (where X is the applicable threshold) and their candles are NOT stored. This matches existing behavior but with the correct threshold per tier.

### Runner Universe Selection (AC9-AC12)

9. **AC9** — The `OpenPosition` interface in `runner.ts` gains a third tier value: `symbolTier: 'NIFTY50' | 'NIFTY100' | 'NIFTY500'`. The `getSymbolTier()` function returns `'NIFTY500'` for symbols in `NIFTY500_EXTRA_SYMBOLS` that are not in `NIFTY100_SYMBOLS`.

10. **AC10** — `slippage.ts` adds a `NIFTY500` tier with slippage of 12 bps (0.12%) — midcap/smallcap stocks have wider spreads. The type signature becomes `tier?: 'NIFTY50' | 'NIFTY100' | 'NIFTY500'`.

11. **AC11** — The runner's candle-loading loop (currently hardcoded to `NIFTY100_SYMBOLS` at line 246) reads the agent's `universe` parameter from `agentParamsSnapshot` (or agent.strategy.params as fallback). If `universe === 'NIFTY500'`, it loads candles for `NIFTY500_SYMBOLS`. If `universe === 'NIFTY100'` or undefined/missing, it loads `NIFTY100_SYMBOLS` (backward-compatible default).

12. **AC12** — The signal-scanning loop (currently iterating `NIFTY100_SYMBOLS` at line 625) uses the same universe-resolved symbol list. No hardcoded `NIFTY100_SYMBOLS` remains in the signal loop.

### Agent Configuration (AC13-AC14)

13. **AC13** — `agent_02_breakout`'s agent document in MongoDB gets `strategy.params.set('universe', 'NIFTY500')`. All other agents retain `universe: 'NIFTY100'` (or no `universe` param, which defaults to NIFTY100 per AC11).

14. **AC14** — The `SECTOR_MAP` in `runner.ts` is extended with sector mappings for at least 80% of the new Nifty 500 symbols. Unmapped symbols fall through to `'OTHER'` (existing behavior). The correlation guard (max 2 per sector) applies to the expanded universe.

### Backtest Validation (AC15-AC17)

15. **AC15** — After running a backtest for `agent_02_breakout` with `universe: 'NIFTY500'` over 2023-04-01 to 2026-04-01, the total trade count is between 60 and 150. (Current Nifty 100 baseline is ~36 trades — the expanded universe should roughly double or triple it.)

16. **AC16** — The `BacktestRun` document includes a `universe` field recording which symbol list was used (`'NIFTY100'` or `'NIFTY500'`). This is informational for reproducibility.

17. **AC17** — Survivorship bias caveat (40% haircut + `generateSurvivorshipNote()`) is present on all backtest output. The survivorship note includes a mention that Nifty 500 membership is applied retrospectively and introduces additional look-ahead bias beyond the standard Nifty 100 caveat.

### Isolation (AC18)

18. **AC18** — Running a backtest for `agent_01_vcp` (which has no `universe` param or `universe: 'NIFTY100'`) produces identical results to before this sprint — same trade count, same symbols, same metrics. The Nifty 500 expansion is invisible to agents that do not opt in.

---

## Technical Approach

### Files to create
- None

### Files to modify
- `server/groww.ts` — add `NIFTY500_EXTRA_SYMBOLS` and `NIFTY500_SYMBOLS` exports (AC1-AC2)
- `server/scripts/fetchCandles.ts` — add `--universe` CLI flag, tiered liquidity threshold (AC4-AC5, AC7-AC8)
- `server/backtest/runner.ts` — universe-aware candle loading, universe-aware signal loop, extended `symbolTier`, extended `SECTOR_MAP` (AC9, AC11-AC12, AC14)
- `server/lib/slippage.ts` — add `NIFTY500` tier at 12 bps (AC10)
- `server/models/BacktestRun.ts` — add optional `universe` field to schema (AC16)

### New dependencies
- None

### MongoDB schema changes
- `backtest_runs`: add optional field `universe: String` (enum: `['NIFTY100', 'NIFTY500']`, default: `'NIFTY100'`)
- `backtest_candles`: no schema change — new symbols use the same schema

### New cron jobs
- None

### New API routes
- None

---

## Approval Criteria for QA Gate

### Minimum
All 18 acceptance criteria pass.

### Test scenarios QA must run

1. **Symbol list integrity**:
   ```bash
   npx tsx -e "import { NIFTY500_SYMBOLS, NIFTY100_SYMBOLS, NIFTY500_EXTRA_SYMBOLS } from './server/groww.js'; const overlap = NIFTY500_EXTRA_SYMBOLS.filter(s => NIFTY100_SYMBOLS.includes(s)); console.log('total:', NIFTY500_SYMBOLS.length, 'extra:', NIFTY500_EXTRA_SYMBOLS.length, 'overlap:', overlap.length); console.assert(overlap.length === 0, 'OVERLAP FOUND')"
   ```

2. **Fetch candles for new symbols** (run once, long operation):
   ```bash
   npx tsx server/scripts/fetchCandles.ts --universe NIFTY500_EXTRA --days 1080
   ```
   Verify completion summary shows 350+ symbols fetched.

3. **Verify candle count in MongoDB**:
   ```bash
   npx tsx -e "import mongoose from 'mongoose'; import { connectDB } from './server/lib/db.js'; import { BacktestCandle } from './server/models/BacktestCandle.js'; import { NIFTY500_EXTRA_SYMBOLS } from './server/groww.js'; await connectDB(); const count = await BacktestCandle.countDocuments({ symbol: { \$in: NIFTY500_EXTRA_SYMBOLS } }); const symbolCount = (await BacktestCandle.distinct('symbol', { symbol: { \$in: NIFTY500_EXTRA_SYMBOLS } })).length; console.log('candles:', count, 'symbols:', symbolCount); await mongoose.disconnect()"
   ```

4. **Backtest agent_02 with NIFTY500**:
   ```bash
   curl -X POST http://localhost:3001/api/backtest-runs \
     -H 'Content-Type: application/json' \
     -d '{"agentId":"agent_02_breakout","dateRange":{"start":"2023-04-01","end":"2026-04-01"}}'
   ```
   Verify response has 60-150 trades and `universe: 'NIFTY500'` in the run document.

5. **Backtest agent_01 unchanged** (isolation check):
   ```bash
   curl -X POST http://localhost:3001/api/backtest-runs \
     -H 'Content-Type: application/json' \
     -d '{"agentId":"agent_01_vcp","dateRange":{"start":"2023-04-01","end":"2026-04-01"}}'
   ```
   Verify trade count matches previous agent_01 baseline (no change).

6. **Slippage tier check**: Inspect agent_02 backtest orders — orders for Nifty 500 extra symbols should show ~12 bps slippage, Nifty 50 symbols ~3 bps, Nifty 51-100 ~7.5 bps.

7. **Survivorship note check**: Verify the BacktestRun document's `survivorshipNote` mentions Nifty 500 retrospective membership bias.

### Known edge cases
- Some Nifty 500 symbols may not exist on Groww (delisted, recently added) — fetchCandles must log and continue, never abort (existing AC9 from backtest-runner sprint).
- Symbols with very thin volume will be filtered by the 50 Cr threshold — this is intentional.
- The 400-symbol fetch will use approximately 400 of the 5000 daily Groww API quota. Do not run on the same day as other heavy API operations.

---

## Known Risks From LEARNINGS.md

1. **[2026-04-04] Compound unique index with Date field** — `backtest_candles` already normalises dates to midnight UTC. The new symbols use the same `upsertCandles()` path, so no new risk. But Engineering must verify that no new date-handling code is introduced.

2. **[2026-04-05] NSE website API requires session cookie** — Not directly relevant (we use Groww API, not NSE), but if any future lookup of Nifty 500 membership uses NSE endpoints, it must go through `nseClient.ts`.

3. **[2026-04-04] In-memory sequential counters reset on server restart** — The backtest order ID generator is already run-scoped (`bt_{runId}_{symbol}_{date}_{seq}`) so no collision risk. No new counters are added in this sprint.

4. **Groww API rate limit (10 req/s, 5000/day)** — The ~400 symbol fetch will consume 400 of the 5000 daily quota. If running alongside other operations, the daily limit could be exhausted. Engineering should document this in the fetch script's help text.

---

## Out of Scope

- **Delivery percentage filter**: Groww API does not provide delivery data in OHLCV. Not adding a new data source for this.
- **Other agents using NIFTY500**: Only agent_02_breakout is expanded. Other agents stay on NIFTY100.
- **Weekly candles for NIFTY500**: Only daily candles are fetched. Weekly aggregation is not needed for agent_02.
- **Live trading universe expansion**: This is backtest-only. Live signal scanning is not changed.
- **Automatic Nifty 500 rebalancing**: The symbol list is a static constant. No periodic refresh from an index provider.
- **SECTOR_MAP for ALL 400 symbols**: 80% coverage is the target. The remaining 20% map to 'OTHER' and the correlation guard treats them as uncorrelated (acceptable for a first pass).

---

## Open Questions

1. **Exact Nifty 500 symbol list**: The ~400 symbols need to be curated. Engineering should use the current NSE Nifty 500 constituent list (available at niftyindices.com) and cross-reference with Groww's instrument CSV to confirm each symbol exists on Groww. Symbols not found on Groww should be excluded and documented.

2. **SECTOR_MAP maintenance**: Adding 300+ new sector mappings is mechanical but tedious. Should Engineering generate this from an external sector classification source, or manually curate it? Recommendation: manually curate the top 200 by market cap, leave the rest as 'OTHER'.

3. **agent_02 parameter tuning**: With a larger universe, the breakout signal may need parameter adjustments (e.g., tighter consolidationPct for midcaps). This is explicitly NOT in scope for this sprint — we run with existing params first, observe results, then tune in a follow-up sprint.

---

## Data Dependency Warning

This sprint has a hard data dependency. Before any backtest can run against the expanded universe:

1. Candles for ~400 new symbols must be fetched from Groww API
2. Estimated time: 40-60 minutes (400 symbols, ~120ms between requests + 1s pause every 10)
3. Estimated Groww API quota usage: 400 of 5000 daily requests
4. Command: `npx tsx server/scripts/fetchCandles.ts --universe NIFTY500_EXTRA --days 1080`
5. This is a one-time operation. Subsequent runs only need incremental updates.

---
