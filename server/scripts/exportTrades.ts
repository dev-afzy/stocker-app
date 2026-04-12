#!/usr/bin/env node
/**
 * exportTrades — Trade Analysis Excel Exporter
 * Exports backtest orders from MongoDB to a multi-sheet .xlsx file.
 *
 * Usage:
 *   npx tsx server/scripts/exportTrades.ts
 *   npx tsx server/scripts/exportTrades.ts --agent agent_01_vcp
 *   npx tsx server/scripts/exportTrades.ts --runId bt_agent_01_vcp_20260408_001
 *   npx tsx server/scripts/exportTrades.ts --agent agent_01_vcp --runId bt_xxx
 */

import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import ExcelJS from 'exceljs';
import { connectDB, getIsConnected } from '../lib/db.js';
import { Order, IOrder } from '../models/Order.js';

// ---------------------------------------------------------------------------
// CLI arg parsing
// ---------------------------------------------------------------------------
function parseArgs(): { agentId: string | undefined; runId: string | undefined } {
  const args = process.argv.slice(2);
  let agentId: string | undefined;
  let runId: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--agent' && args[i + 1]) { agentId = args[i + 1]; i++; }
    if (args[i] === '--runId' && args[i + 1]) { runId = args[i + 1]; i++; }
  }
  return { agentId, runId };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function fmtDate(d: Date | undefined | null): string {
  if (!d) return '';
  const dt = new Date(d);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtPrice(n: number | undefined | null): string | number {
  if (n == null) return '';
  return parseFloat(n.toFixed(2));
}

function fmtPnlPct(n: number | undefined | null): string {
  // pnlPct is already a percentage number (5.0 = 5%). Display directly.
  if (n == null) return '';
  return n.toFixed(2) + '%';
}

function fmtPnlAbs(n: number | undefined | null): string {
  if (n == null) return '';
  return '₹' + n.toFixed(2);
}

function formatPartialExits(
  partialExits: Array<{ date?: Date; price?: number; pctOfPosition?: number; reason?: string }> | undefined | null
): string {
  if (!partialExits || partialExits.length === 0) return '';
  return partialExits
    .map(pe => {
      const pct = pe.pctOfPosition ?? 0;
      const price = (pe.price ?? 0).toFixed(2);
      const reason = pe.reason ?? '';
      return `${pct}% @ ${price} (${reason})`;
    })
    .join('; ');
}

function mean(arr: number[]): number {
  return arr.length > 0 ? arr.reduce((s, v) => s + v, 0) / arr.length : 0;
}

// Row fill colors
const GREEN_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFCCFFCC' },
};
const RED_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFCCCC' },
};

function getRowFill(pnlPct: number | undefined | null): ExcelJS.Fill | null {
  if (pnlPct == null || pnlPct === 0) return null;
  return pnlPct > 0 ? GREEN_FILL : RED_FILL;
}

function applyRowFill(row: ExcelJS.Row, fill: ExcelJS.Fill | null): void {
  if (!fill) return;
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.fill = fill;
  });
}

// Column headers for trade sheets (AC7)
const TRADE_HEADERS = [
  'Trade ID',        // A
  'Agent',           // B
  'Symbol',          // C
  'Entry Date',      // D
  'Exit Date',       // E
  'Hold Days',       // F
  'Entry Price',     // G
  'Exit Price',      // H
  'Stop Loss',       // I
  'Target 1',        // J
  'Target 2',        // K
  'Shares',          // L
  'Capital at Risk', // M
  'P&L %',           // N
  'P&L Absolute',    // O
  'Exit Reason',     // P
  'Setup',           // Q
  'Partial Exits',   // R
  'Run ID',          // S
  'Market Regime',   // T
];

// ---------------------------------------------------------------------------
// Build one row of data from an order
// ---------------------------------------------------------------------------
function orderToRow(o: IOrder): (string | number)[] {
  const entryPrice = o.effectiveEntryPrice ?? o.entryPrice ?? null;
  return [
    o.orderId ?? '',
    o.agentId ?? '',
    o.symbol ?? '',
    fmtDate(o.entryDate),
    fmtDate(o.exitDate),
    o.holdingDays ?? '',
    fmtPrice(entryPrice),
    fmtPrice(o.exitPrice),
    fmtPrice(o.stopLoss),
    fmtPrice(o.target1),
    fmtPrice(o.target2),
    o.positionSizeShares ?? '',
    fmtPrice(o.capitalAtRisk),
    fmtPnlPct(o.pnlPct),
    fmtPnlAbs(o.pnlAbsolute),
    o.exitReason ?? '',
    o.setup ?? '',
    formatPartialExits(o.partialExits),
    o.backtestRunId ?? '',
    (o.marketAtEntry?.niftyBias) ?? '',
  ];
}

// ---------------------------------------------------------------------------
// Set column widths on a worksheet (AC11)
// ---------------------------------------------------------------------------
function setColumnWidths(ws: ExcelJS.Worksheet, headers: string[]): void {
  headers.forEach((header, idx) => {
    const col = ws.getColumn(idx + 1);
    // Setup column (Q = index 16, 1-based 17) gets width 40
    if (header === 'Setup') {
      col.width = 40;
    } else {
      col.width = Math.max(header.length + 2, 12);
    }
  });
}

// ---------------------------------------------------------------------------
// Add summary section to a trade worksheet (AC9)
// ---------------------------------------------------------------------------
function addSummarySection(ws: ExcelJS.Worksheet, orders: IOrder[], lastDataRow: number): void {
  const startRow = lastDataRow + 2;

  const totalTrades = orders.length;
  const wins = orders.filter(o => (o.pnlPct ?? 0) > 0).length;
  const losses = totalTrades - wins;
  const winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
  const avgPnl = mean(orders.map(o => o.pnlPct ?? 0));

  const grossWins = orders
    .filter(o => (o.pnlPct ?? 0) > 0)
    .reduce((s, o) => s + (o.pnlPct ?? 0), 0);
  const grossLosses = Math.abs(
    orders
      .filter(o => (o.pnlPct ?? 0) < 0)
      .reduce((s, o) => s + (o.pnlPct ?? 0), 0)
  );
  const profitFactor = grossLosses > 0 ? grossWins / grossLosses : Infinity;

  // Best / worst trades
  const pnlValues = orders.map(o => ({ pnl: o.pnlPct ?? 0, symbol: o.symbol }));
  const bestTrade = pnlValues.length > 0
    ? pnlValues.reduce((best, cur) => cur.pnl > best.pnl ? cur : best)
    : null;
  const worstTrade = pnlValues.length > 0
    ? pnlValues.reduce((worst, cur) => cur.pnl < worst.pnl ? cur : worst)
    : null;

  const summaryRows: [string, string][] = [
    ['Total Trades', String(totalTrades)],
    ['Wins', String(wins)],
    ['Losses', String(losses)],
    ['Win Rate', winRate.toFixed(1) + '%'],
    ['Avg P&L %', avgPnl.toFixed(2) + '%'],
    ['Profit Factor', isFinite(profitFactor) ? profitFactor.toFixed(2) : 'Inf'],
    [
      'Best Trade',
      bestTrade ? bestTrade.pnl.toFixed(2) + '% (' + bestTrade.symbol + ')' : 'N/A',
    ],
    [
      'Worst Trade',
      worstTrade ? worstTrade.pnl.toFixed(2) + '% (' + worstTrade.symbol + ')' : 'N/A',
    ],
  ];

  summaryRows.forEach(([label, value], i) => {
    const row = ws.getRow(startRow + i);
    const labelCell = row.getCell(1);
    const valueCell = row.getCell(2);
    labelCell.value = label;
    labelCell.font = { bold: true };
    valueCell.value = value;
    row.commit();
  });
}

// ---------------------------------------------------------------------------
// Add header + data rows + summary to a trade worksheet
// ---------------------------------------------------------------------------
function addTradeRows(ws: ExcelJS.Worksheet, orders: IOrder[]): void {
  // Header row
  const headerRow = ws.addRow(TRADE_HEADERS);
  headerRow.font = { bold: true };
  headerRow.commit();

  // Data rows
  for (const o of orders) {
    const rowData = orderToRow(o);
    const row = ws.addRow(rowData);
    const fill = getRowFill(o.pnlPct);
    applyRowFill(row, fill);
    row.commit();
  }

  setColumnWidths(ws, TRADE_HEADERS);

  // Summary section starts 2 rows below last data row
  const lastDataRow = 1 + orders.length; // header=1, data rows follow
  addSummarySection(ws, orders, lastDataRow);
}

// ---------------------------------------------------------------------------
// Symbol Analysis sheet (AC10)
// ---------------------------------------------------------------------------
const SYMBOL_HEADERS = [
  'Symbol',        // A
  'Total Trades',  // B
  'Wins',          // C
  'Losses',        // D
  'Win %',         // E
  'Avg P&L %',     // F
  'Total P&L %',   // G
  'Total P&L Abs', // H
  'Avg Hold Days', // I
];

function buildSymbolAnalysis(ws: ExcelJS.Worksheet, orders: IOrder[]): void {
  // Aggregate per symbol
  const symbolMap = new Map<string, IOrder[]>();
  for (const o of orders) {
    const sym = o.symbol;
    if (!symbolMap.has(sym)) symbolMap.set(sym, []);
    symbolMap.get(sym)!.push(o);
  }

  type SymbolRow = {
    symbol: string;
    total: number;
    wins: number;
    losses: number;
    winPct: number;
    avgPnl: number;
    totalPnl: number;
    totalPnlAbs: number;
    avgHoldDays: number;
  };

  const rows: SymbolRow[] = [];
  for (const [symbol, symOrders] of symbolMap.entries()) {
    const total = symOrders.length;
    const wins = symOrders.filter(o => (o.pnlPct ?? 0) > 0).length;
    const losses = total - wins;
    const winPct = total > 0 ? (wins / total) * 100 : 0;
    const avgPnl = mean(symOrders.map(o => o.pnlPct ?? 0));
    const totalPnl = symOrders.reduce((s, o) => s + (o.pnlPct ?? 0), 0);
    const totalPnlAbs = symOrders.reduce((s, o) => s + (o.pnlAbsolute ?? 0), 0);
    const avgHoldDays = mean(symOrders.map(o => o.holdingDays ?? 0));
    rows.push({ symbol, total, wins, losses, winPct, avgPnl, totalPnl, totalPnlAbs, avgHoldDays });
  }

  // Sort by Total P&L % descending (AC10 — best symbols first, worst last)
  rows.sort((a, b) => b.totalPnl - a.totalPnl);

  // Header row
  const headerRow = ws.addRow(SYMBOL_HEADERS);
  headerRow.font = { bold: true };
  headerRow.commit();

  // Data rows
  for (const r of rows) {
    const rowData = [
      r.symbol,
      r.total,
      r.wins,
      r.losses,
      r.winPct.toFixed(1) + '%',
      r.avgPnl.toFixed(2) + '%',
      r.totalPnl.toFixed(2) + '%',
      parseFloat(r.totalPnlAbs.toFixed(2)),
      parseFloat(r.avgHoldDays.toFixed(1)),
    ];
    const row = ws.addRow(rowData);
    const fill = getRowFill(r.totalPnl);
    applyRowFill(row, fill);
    row.commit();
  }

  // Column widths
  SYMBOL_HEADERS.forEach((header, idx) => {
    const col = ws.getColumn(idx + 1);
    col.width = Math.max(header.length + 2, 12);
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main(): Promise<void> {
  const { agentId, runId } = parseArgs();

  await connectDB();

  // AC13: detect MongoDB connection failure and exit with code 1
  if (!getIsConnected()) {
    console.error('[exportTrades] Could not connect to MongoDB. Check MONGODB_URI.');
    process.exit(1);
  }

  const query: Record<string, unknown> = { isHistorical: true, dataSource: 'BACKTEST' };
  if (agentId) query['agentId'] = agentId;
  if (runId) query['backtestRunId'] = runId;

  let orders: IOrder[];
  try {
    orders = await Order.find(query).sort({ entryDate: 1 }).lean() as IOrder[];
  } catch (err) {
    console.error('[exportTrades] Query failed:', (err as Error).message);
    await mongoose.disconnect();
    process.exit(1);
  }

  // AC4: zero results
  if (orders.length === 0) {
    console.log('No backtest orders found matching filters.');
    await mongoose.disconnect();
    process.exit(0);
  }

  // Build workbook
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Stocker exportTrades';
  workbook.created = new Date();

  // AC5: "All Trades" sheet
  const allSheet = workbook.addWorksheet('All Trades');
  addTradeRows(allSheet, orders);

  // AC6: one sheet per agent, sorted by entryDate (already sorted globally)
  const byAgent = new Map<string, IOrder[]>();
  for (const o of orders) {
    const key = o.agentId;
    if (!byAgent.has(key)) byAgent.set(key, []);
    byAgent.get(key)!.push(o);
  }

  for (const [aid, agentOrders] of byAgent.entries()) {
    // Truncate to 31 chars (Excel sheet name limit)
    const sheetName = aid.length > 31 ? aid.slice(0, 31) : aid;
    const agentSheet = workbook.addWorksheet(sheetName);
    addTradeRows(agentSheet, agentOrders);
  }

  // AC10: Symbol Analysis sheet
  const symbolSheet = workbook.addWorksheet('Symbol Analysis');
  buildSymbolAnalysis(symbolSheet, orders);

  // AC2: ensure reports/ directory exists
  const reportsDir = path.resolve(process.cwd(), 'reports');
  fs.mkdirSync(reportsDir, { recursive: true });

  // AC1: output filename with today's date
  const now = new Date();
  const yyyymmdd = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('');
  const outputPath = path.join(reportsDir, `trades_${yyyymmdd}.xlsx`);

  try {
    await workbook.xlsx.writeFile(outputPath);
  } catch (err) {
    console.error('[exportTrades] Failed to write file:', (err as Error).message);
    await mongoose.disconnect();
    process.exit(1);
  }

  // AC12
  console.log(`Exported ${orders.length} trades to reports/trades_${yyyymmdd}.xlsx`);

  await mongoose.disconnect();
  process.exit(0);
}

main().catch(err => {
  console.error('[exportTrades] Fatal:', err);
  process.exit(1);
});
