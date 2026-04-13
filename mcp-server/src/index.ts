#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { runAnalysis } from "./stocklens/orchestrator.js";
import { runSwingScan } from "./swinglens/screener.js";

const API_KEY = process.env.GROWW_API_KEY;
const BASE = "https://api.groww.in";
const INSTRUMENTS_URL = "https://growwapi-assets.groww.in/instruments/instrument.csv";

// ── Groww fetch helper ────────────────────────────────────────────────────────

async function growwFetch(path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  if (!API_KEY) throw new Error("GROWW_API_KEY environment variable is not set.");

  const url = new URL(path, BASE);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

  const res = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      Accept: "application/json",
      "X-API-VERSION": "1.0",
    },
  });

  if (!res.ok) throw new Error(`HTTP ${res.status} from Groww API`);

  const data = (await res.json()) as Record<string, unknown>;

  if (data["status"] === "FAILURE") {
    const err = data["error"] as Record<string, string> | undefined;
    throw new Error(`Groww API error: ${err?.message ?? JSON.stringify(data)}`);
  }

  return (data["payload"] as Record<string, unknown>) ?? data;
}

// ── Instruments CSV cache ─────────────────────────────────────────────────────

interface Instrument {
  exchange: string;
  trading_symbol: string;
  name: string;
  instrument_type: string;
  segment: string;
  series: string;
  isin: string;
}

let instrumentsCache: Instrument[] | null = null;

async function getInstruments(): Promise<Instrument[]> {
  if (instrumentsCache) return instrumentsCache;

  const res = await fetch(INSTRUMENTS_URL);
  if (!res.ok) throw new Error(`Failed to fetch instruments CSV: HTTP ${res.status}`);
  const text = await res.text();

  const lines = text.trim().split("\n");
  const headers = lines[0].split(",");

  const idx = (col: string) => headers.indexOf(col);
  const iExchange = idx("exchange");
  const iTradingSymbol = idx("trading_symbol");
  const iName = idx("name");
  const iInstrumentType = idx("instrument_type");
  const iSegment = idx("segment");
  const iSeries = idx("series");
  const iIsin = idx("isin");

  instrumentsCache = lines.slice(1).map((line) => {
    const cols = line.split(",");
    return {
      exchange: cols[iExchange] ?? "",
      trading_symbol: cols[iTradingSymbol] ?? "",
      name: cols[iName] ?? "",
      instrument_type: cols[iInstrumentType] ?? "",
      segment: cols[iSegment] ?? "",
      series: cols[iSeries] ?? "",
      isin: cols[iIsin] ?? "",
    };
  });

  return instrumentsCache;
}

// ── Date helpers ──────────────────────────────────────────────────────────────

function toGrowwDate(d: Date): string {
  // Format: "YYYY-MM-DD HH:MM:SS" in IST (UTC+5:30)
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().replace("T", " ").substring(0, 19);
}

function marketOpen(d: Date): Date {
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 3, 45, 0)); // 09:15 IST = 03:45 UTC
}

function marketClose(d: Date): Date {
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 10, 0, 0)); // 15:30 IST = 10:00 UTC
}

// ── Server ────────────────────────────────────────────────────────────────────

const server = new McpServer({
  name: "stock-mcp",
  version: "2.0.0",
});

// ── Tool 1: Real-time quote ───────────────────────────────────────────────────
server.tool(
  "get_stock_quote",
  "Get the latest real-time quote for an Indian stock. Uses Groww live data API.",
  {
    trading_symbol: z.string().describe("NSE/BSE trading symbol e.g. RELIANCE, HDFCBANK, NTPC"),
    exchange: z.enum(["NSE", "BSE"]).default("NSE").describe("Exchange: NSE or BSE"),
    segment: z.enum(["CASH", "FNO"]).default("CASH").describe("Segment: CASH (equity) or FNO"),
  },
  async ({ trading_symbol, exchange, segment }) => {
    const payload = await growwFetch("/v1/live-data/quote", {
      trading_symbol,
      exchange,
      segment,
    });

    const result = {
      symbol: `${exchange}:${trading_symbol}`,
      price: payload["last_price"],
      change: payload["day_change"],
      change_pct: payload["day_change_perc"],
      open: (payload["ohlc"] as Record<string, number> | undefined)?.open,
      high: (payload["ohlc"] as Record<string, number> | undefined)?.high,
      low: (payload["ohlc"] as Record<string, number> | undefined)?.low,
      prev_close: (payload["ohlc"] as Record<string, number> | undefined)?.close,
      volume: payload["volume"],
      week_52_low: payload["week_52_low"],
      week_52_high: payload["week_52_high"],
      lower_circuit: payload["lower_circuit_limit"],
      upper_circuit: payload["upper_circuit_limit"],
      avg_price: payload["average_price"],
    };

    return {
      content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
    };
  }
);

// ── Tool 2: Historical daily data ─────────────────────────────────────────────
server.tool(
  "get_stock_history",
  "Get daily historical OHLCV candle data for an Indian stock via Groww.",
  {
    trading_symbol: z.string().describe("NSE/BSE trading symbol e.g. RELIANCE"),
    exchange: z.enum(["NSE", "BSE"]).default("NSE").describe("Exchange: NSE or BSE"),
    segment: z.enum(["CASH", "FNO"]).default("CASH").describe("Segment: CASH or FNO"),
    days: z
      .number()
      .int()
      .min(1)
      .max(1080)
      .default(30)
      .describe("Number of calendar days of history to return (1–1080)"),
  },
  async ({ trading_symbol, exchange, segment, days }) => {
    const now = new Date();
    const startDate = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

    const payload = await growwFetch("/v1/historical/candle/range", {
      trading_symbol,
      exchange,
      segment,
      start_time: toGrowwDate(marketOpen(startDate)),
      end_time: toGrowwDate(marketClose(now)),
      interval_in_minutes: "1440", // daily candles
    });

    const candles = payload["candles"] as [number, number, number, number, number, number][] | undefined;

    if (!candles || candles.length === 0) {
      return {
        content: [{ type: "text" as const, text: `No historical data for "${trading_symbol}" on ${exchange}.` }],
      };
    }

    const rows = candles.map(([ts, open, high, low, close, volume]) => ({
      date: new Date(ts * 1000).toISOString().substring(0, 10),
      open: open.toFixed(2),
      high: high.toFixed(2),
      low: low.toFixed(2),
      close: close.toFixed(2),
      volume,
    }));

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({ symbol: `${exchange}:${trading_symbol}`, candles: rows.length, data: rows }, null, 2),
        },
      ],
    };
  }
);

// ── Tool 3: Symbol search ─────────────────────────────────────────────────────
server.tool(
  "search_stock_symbol",
  "Search for an Indian stock by company name or ticker symbol. Returns matching instruments from Groww.",
  {
    query: z.string().describe("Company name or partial symbol e.g. Reliance, HDFC, NTPC"),
    exchange: z
      .enum(["NSE", "BSE", "ALL"])
      .default("ALL")
      .describe("Filter by exchange or ALL"),
    limit: z.number().int().min(1).max(20).default(10).describe("Max results to return"),
  },
  async ({ query, exchange, limit }) => {
    const instruments = await getInstruments();
    const q = query.toLowerCase();

    const matches = instruments
      .filter((inst) => {
        if (inst.segment !== "CASH") return false; // equity only
        if (exchange !== "ALL" && inst.exchange !== exchange) return false;
        return inst.trading_symbol.toLowerCase().includes(q) || inst.name.toLowerCase().includes(q);
      })
      .slice(0, limit)
      .map((inst) => ({
        symbol: inst.trading_symbol,
        name: inst.name,
        exchange: inst.exchange,
        series: inst.series,
        isin: inst.isin,
      }));

    return {
      content: [
        {
          type: "text" as const,
          text: matches.length > 0 ? JSON.stringify(matches, null, 2) : `No results found for "${query}"`,
        },
      ],
    };
  }
);

// ── Tool 4: StockLens multi-agent analysis ────────────────────────────────────
server.tool(
  "analyze_stock",
  "Run a multi-agent probabilistic analysis on an Indian stock. Analyses price trends, chart patterns, volume/flow, news sentiment, Reddit retail sentiment, and NSE fundamentals. Returns a BUY/HOLD/AVOID verdict with win probability, key bullish/bearish factors, entry/exit signals, and a synthesis paragraph.",
  {
    symbol: z.string().describe("NSE/BSE symbol. Accepts formats: RELIANCE.NS, NTPC.NS, TCS.BO, or just RELIANCE"),
    timeframe: z.enum(["1W", "1M", "3M", "6M", "1Y"]).default("3M").describe("Analysis timeframe. Default 3M."),
  },
  async ({ symbol, timeframe }) => {
    const report = await runAnalysis(symbol, { timeframe, verbose: true })
    return { content: [{ type: "text" as const, text: JSON.stringify(report, null, 2) }] }
  }
);

// ── Tool 5: SwingLens watchlist scan ─────────────────────────────────────────
server.tool(
  "swing_scan",
  "Scan a watchlist of Indian stocks for swing trading setups. Checks Nifty market structure first (aborts if index is in downtrend), filters by liquidity (≥ 5 Cr daily turnover), then detects 4 high-probability swing setups: VCP, Breakout from consolidation, Bull Flag, and Pullback to rising EMA. Returns ranked candidates with entry price, stop-loss, targets, and risk-reward ratio.",
  {
    symbols: z.array(z.string()).min(1).max(50).describe(
      "List of NSE/BSE symbols to scan. Accepts RELIANCE.NS, NTPC.NS, TCS.BO formats or bare symbols like RELIANCE, HDFCBANK."
    ),
    min_rr: z.number().min(1.0).max(5.0).default(2.0).describe(
      "Minimum risk-reward ratio to include a candidate (default 2.0 = 2:1 R:R)."
    ),
  },
  async ({ symbols, min_rr }) => {
    const result = await runSwingScan(symbols, min_rr)
    return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] }
  }
);

// ── Start ─────────────────────────────────────────────────────────────────────
const transport = new StdioServerTransport();
await server.connect(transport);
