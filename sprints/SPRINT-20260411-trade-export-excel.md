---
SPRINT CONTRACT — Trade Analysis Excel Report — 2026-04-11
Status: DRAFT

## What We Are Building

A CLI script (`server/scripts/exportTrades.ts`) that queries backtest orders from MongoDB and exports them to a multi-sheet Excel (.xlsx) file with per-agent sheets, color-coded win/loss rows, summary statistics, and a per-symbol analysis sheet. Run via `npx tsx server/scripts/exportTrades.ts`.

## Acceptance Criteria

1. Running `npx tsx server/scripts/exportTrades.ts` with no arguments queries all orders where `isHistorical: true` AND `dataSource: 'BACKTEST'` and produces `reports/trades_YYYYMMDD.xlsx` (where YYYYMMDD is today's date).
2. The `reports/` directory is auto-created via `fs.mkdirSync(path, { recursive: true })` if it does not exist. No crash if it already exists.
3. The `--agent <agentId>` flag filters orders to only that agent (e.g., `--agent agent_01_vcp`). The `--runId <backtestRunId>` flag filters to only that backtest run. Both can be combined.
4. If zero orders match the query, the script prints "No backtest orders found matching filters." to stdout and exits with code 0 (no file created).
5. The workbook contains one sheet named "All Trades" containing every matched order, sorted by `entryDate` ascending.
6. The workbook contains one additional sheet per distinct `agentId` found in the results (e.g., "agent_01_vcp", "agent_02_breakout"), each containing only that agent's orders sorted by `entryDate` ascending. Sheet names are truncated to 31 characters (Excel limit).
7. Each trade sheet ("All Trades" and per-agent sheets) has these columns in this exact order, with a bold header row:

   | # | Header | Source field | Notes |
   |---|--------|-------------|-------|
   | A | Trade ID | `orderId` | |
   | B | Agent | `agentId` | |
   | C | Symbol | `symbol` | |
   | D | Entry Date | `entryDate` | Formatted as YYYY-MM-DD |
   | E | Exit Date | `exitDate` | Formatted as YYYY-MM-DD, empty string if null |
   | F | Hold Days | `holdingDays` | Empty string if null |
   | G | Entry Price | `effectiveEntryPrice` | 2 decimal places. Fall back to `entryPrice` if `effectiveEntryPrice` is null |
   | H | Exit Price | `exitPrice` | 2 decimal places, empty string if null |
   | I | Stop Loss | `stopLoss` | 2 decimal places, empty string if null |
   | J | Target 1 | `target1` | 2 decimal places, empty string if null |
   | K | Target 2 | `target2` | 2 decimal places, empty string if null |
   | L | Shares | `positionSizeShares` | Empty string if null |
   | M | Capital at Risk | `capitalAtRisk` | 2 decimal places, empty string if null |
   | N | P&L % | `pnlPct` | Display as percentage with 2 decimal places (e.g., if pnlPct=0.05 show "5.00%"). Use Excel number format `0.00%` if pnlPct is stored as decimal, or `0.00"%"` if stored as already-multiplied. See Open Questions. |
   | O | P&L Absolute | `pnlAbsolute` | 2 decimal places with INR symbol, empty string if null |
   | P | Exit Reason | `exitReason` | Raw string: STOPPED_OUT / TARGET1_HIT / TARGET2_HIT / EXPIRED / MANUAL_EXIT. Empty string if null |
   | Q | Setup | `setup` | Full string, no truncation |
   | R | Partial Exits | `partialExits` | Format: "50% @ 245.30 (TARGET1_HIT); 50% @ 260.10 (TARGET2_HIT)" -- join array entries with "; ". Each entry: `${pctOfPosition}% @ ${price.toFixed(2)} (${reason})`. Empty string if array is empty or null |
   | S | Run ID | `backtestRunId` | Empty string if null |
   | T | Market Regime | `marketAtEntry.niftyBias` | Empty string if null or if marketAtEntry is null |

8. Color coding: For every data row, if `pnlPct > 0`, fill the entire row with light green (`CCFFCC`). If `pnlPct < 0`, fill with light red (`FFCCCC`). If `pnlPct === 0` or `pnlPct` is null, no fill.
9. Each trade sheet has a summary section starting 2 rows below the last data row. The summary contains these rows, each in column A (label, bold) and column B (value):

   | Label | Formula |
   |-------|---------|
   | Total Trades | count of orders |
   | Wins | count where pnlPct > 0 |
   | Losses | count where pnlPct <= 0 (including null, treated as 0) |
   | Win Rate | `wins / totalTrades * 100` formatted as "XX.X%" |
   | Avg P&L % | arithmetic mean of all pnlPct values (nulls treated as 0), formatted as "X.XX%" |
   | Profit Factor | `sum(pnlPct where pnlPct > 0) / abs(sum(pnlPct where pnlPct < 0))`. If no losses, display "Inf". Formatted to 2 decimal places |
   | Best Trade | max pnlPct, formatted as percentage with symbol name in parens |
   | Worst Trade | min pnlPct, formatted as percentage with symbol name in parens |

10. The workbook contains a sheet named "Symbol Analysis" with these columns:

    | # | Header | Computation |
    |---|--------|------------|
    | A | Symbol | Distinct symbol values |
    | B | Total Trades | Count of orders for this symbol |
    | C | Wins | Count where pnlPct > 0 |
    | D | Losses | Count where pnlPct <= 0 |
    | E | Win % | wins / total * 100, formatted "XX.X%" |
    | F | Avg P&L % | Mean pnlPct for this symbol, formatted as percentage |
    | G | Total P&L % | Sum of pnlPct for this symbol, formatted as percentage |
    | H | Total P&L Abs | Sum of pnlAbsolute for this symbol, 2 decimal places |
    | I | Avg Hold Days | Mean holdingDays for this symbol, 1 decimal place |

    Rows sorted by Total P&L % descending (best symbols first). Bold header row. Same green/red row fill logic based on Total P&L % column.

11. Column widths are auto-sized: set each column width to `Math.max(headerLength + 2, 12)` (minimum 12 characters). The "Setup" column (Q) gets width 40.
12. The script prints to stdout: "Exported {N} trades to reports/trades_YYYYMMDD.xlsx" on success, then exits with code 0.
13. The script handles MongoDB connection errors by printing the error to stderr and exiting with code 1.

## Technical Approach

- Files to create: [`server/scripts/exportTrades.ts`]
- Files to modify: [`package.json` -- add `exceljs` dependency]
- New dependencies: [`exceljs` (npm package for .xlsx generation)]
- MongoDB schema changes: None
- New cron jobs: None
- New API routes: None

### Script structure (pseudocode)

```
1. Parse CLI args: --agent, --runId (reuse parseArgs pattern from reviewTrades.ts)
2. Connect to MongoDB via connectDB()
3. Build query: { isHistorical: true, dataSource: 'BACKTEST', ...optional agent/runId filters }
4. Fetch orders: Order.find(query).sort({ entryDate: 1 }).lean()
5. If zero results: print message, disconnect, exit 0
6. Create ExcelJS Workbook
7. Build "All Trades" sheet with all orders
8. Group orders by agentId (Map<string, IOrder[]>)
9. For each agent group: create a sheet with that agent's orders
10. Build "Symbol Analysis" sheet from aggregated per-symbol stats
11. Ensure reports/ directory exists
12. Write workbook to reports/trades_YYYYMMDD.xlsx
13. Print success message
14. Disconnect MongoDB, exit 0
```

### Helper functions to extract

- `formatPartialExits(partialExits)` -- formats the partial exits array to the string format in AC7 column R
- `addTradeRows(worksheet, orders)` -- adds header, data rows, color coding, and summary section (reused for All Trades and per-agent sheets)
- `buildSymbolAnalysis(worksheet, orders)` -- computes per-symbol aggregations and populates the sheet

## Approval Criteria for QA Gate

- Minimum: all 13 acceptance criteria pass
- Test scenarios QA must run:

  1. `npx tsx server/scripts/exportTrades.ts` -- verify file created at `reports/trades_YYYYMMDD.xlsx`, open in Excel/LibreOffice, confirm all sheets exist, column order matches AC7, green/red fills visible
  2. `npx tsx server/scripts/exportTrades.ts --agent agent_01_vcp` -- verify only agent_01_vcp orders appear in "All Trades" and only one agent sheet exists
  3. `npx tsx server/scripts/exportTrades.ts --runId bt_agent_01_vcp_20260408_001` -- verify only orders from that run appear
  4. `npx tsx server/scripts/exportTrades.ts --agent nonexistent_agent` -- verify "No backtest orders found matching filters." printed, no file created, exit code 0
  5. Manually delete `reports/` directory, run export again -- verify directory is auto-created
  6. Open the generated .xlsx and verify: summary row values are arithmetically correct (spot-check 2-3 agents against `reviewTrades.ts` console output for same filters)
  7. Verify "Symbol Analysis" sheet is sorted by Total P&L % descending
  8. Verify partial exits column correctly formats multi-exit orders (find at least one order with partialExits array length > 0)

- Known edge cases:
  - Orders where `effectiveEntryPrice` is null but `entryPrice` exists (AC7 column G fallback)
  - Orders where `partialExits` is undefined vs empty array
  - Orders where `pnlPct` is null (treat as 0 for win/loss classification and averages)
  - Orders where `marketAtEntry` is null (column T should be empty string)
  - Agent IDs longer than 31 characters (Excel sheet name limit -- truncate)

## Known Risks From LEARNINGS.md

1. **isHistorical filter** -- The query MUST include `isHistorical: true` AND `dataSource: 'BACKTEST'`. Never mix live and backtest records. (MASTER.md Financial Correctness Rule #5)
2. **server/tsconfig.json glob picks up React frontend files** -- The new file is under `server/scripts/` which is already included. No tsconfig change needed, but verify `exceljs` types resolve.

## Out of Scope

- Live trade export (only backtest orders with `isHistorical: true`)
- PDF report generation
- API endpoint for triggering exports (CLI only)
- Chart/graph generation within Excel
- Survivorship bias caveat in the Excel output (this is a raw data dump, not a performance report -- the backtest run documents already carry `survivorshipNote`)
- Email/notification on export completion
- Streaming/pagination for very large datasets (if >50k orders become an issue, revisit)

## Open Questions

1. **pnlPct storage format**: The `reviewTrades.ts` script has `formatPct` that multiplies by 100 before displaying, suggesting `pnlPct` is stored as a decimal (0.05 = 5%). Confirm this assumption by checking a sample document in MongoDB. If confirmed, use Excel format `0.00%` which expects the decimal form. **Engineering: inspect one backtest order's pnlPct value before implementing the column format.**

---
