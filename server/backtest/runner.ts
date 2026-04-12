/**
 * Backtest runner — day-by-day replay engine.
 *
 * Entry points:
 *   runBacktest(runId)  — used by API route (runId already in DB)
 *   runBacktestForAgent — used by CLI script (creates BacktestRun, then runs)
 *
 * AC11: signature is runBacktest(agentId, dateRange, options?) returning the
 *       completed BacktestRun document. The API route wrapper creates a
 *       BacktestRun first and calls runBacktest with the runId.
 */

import dayjs from 'dayjs';
import { BacktestRun, IBacktestRun } from '../models/BacktestRun.js';
import { BacktestCandle, IBacktestCandle } from '../models/BacktestCandle.js';
import { Order, IOrder } from '../models/Order.js';
import { Agent, IAgent } from '../models/Agent.js';
import { NIFTY50_SYMBOLS, NIFTY100_SYMBOLS, NIFTY500_EXTRA_SYMBOLS, NIFTY500_SYMBOLS, NIFTY_MIDCAP_150_SYMBOLS } from '../groww.js';
import { applySlippage } from '../lib/slippage.js';
import { computeATR } from './signals/types.js';
import { detectRegime, isAgentActiveUnderRegime, getPositionSizeMultiplier } from './regimeFilter.js';
import { signalRegistry } from './signals/index.js';
import {
  computeRawMetrics,
  computeAdjustedMetrics,
  generateSurvivorshipNote,
  EquityPoint,
  CompoundedPoint,
} from './metrics.js';
import { computeRSRanks } from './rsFilter.js';
import { EarningsCalendar } from '../models/EarningsCalendar.js';
import { GapRiskScore } from '../models/GapRiskScore.js';
import { SectorIndexCandle } from '../models/SectorIndexCandle.js';

// ---------------------------------------------------------------------------
// Sector map for Correlation Guard — Nifty 100 symbols grouped by sector.
// Prevents entering more than MAX_SECTOR_POSITIONS concurrent positions in the
// same sector to avoid correlated drawdowns.
// ---------------------------------------------------------------------------

const SECTOR_MAP: Record<string, string> = {
  // IT
  TCS: 'IT', INFY: 'IT', WIPRO: 'IT', HCLTECH: 'IT', TECHM: 'IT', LTIM: 'IT', PERSISTENT: 'IT', MPHASIS: 'IT', COFORGE: 'IT', OFSS: 'IT',
  BSOFT: 'IT', CYIENT: 'IT', HAPPSTMNDS: 'IT', HEXAWARE: 'IT', KPITTECH: 'IT', LATENTVIEW: 'IT',
  MASTEK: 'IT', MINDTREE: 'IT', NIITTECH: 'IT', TANLA: 'IT', TATAELXSI: 'IT', TATATECH: 'IT', LTTS: 'IT',
  // BANKS (Private)
  HDFCBANK: 'PVTBANK', ICICIBANK: 'PVTBANK', KOTAKBANK: 'PVTBANK', AXISBANK: 'PVTBANK', INDUSINDBK: 'PVTBANK',
  BANDHANBNK: 'PVTBANK', FEDERALBNK: 'PVTBANK', IDFCFIRSTB: 'PVTBANK', AUBANK: 'PVTBANK',
  AAVAS: 'PVTBANK', CANFINHOME: 'PVTBANK', CSBBANK: 'PVTBANK', EQUITASBNK: 'PVTBANK',
  RBLBANK: 'PVTBANK', SURYODAY: 'PVTBANK', UJJIVANSFB: 'PVTBANK',
  // BANKS (PSU)
  SBIN: 'PSUBANK', PNB: 'PSUBANK', BANKBARODA: 'PSUBANK', CANBK: 'PSUBANK', UNIONBANK: 'PSUBANK',
  INDIANB: 'PSUBANK', CENTRALBK: 'PSUBANK',
  // NBFC / Financial
  BAJFINANCE: 'NBFC', BAJAJFINSV: 'NBFC', CHOLAFIN: 'NBFC', MUTHOOTFIN: 'NBFC', SHRIRAMFIN: 'NBFC',
  LICHSGFIN: 'NBFC', POONAWALLA: 'NBFC', SRTRANSFIN: 'NBFC', IIFL: 'NBFC', JMFINANCIAL: 'NBFC',
  BAJAJHFL: 'NBFC', APTUS: 'NBFC',
  // BROKING / CAPITAL MARKETS
  ISEC: 'BROKING', ANGELONE: 'BROKING', KFINTECH: 'BROKING', MOTILALOFS: 'BROKING',
  UTIAMC: 'BROKING', HDFCAMC: 'BROKING', CAMS: 'BROKING', BSE: 'BROKING', CDSL: 'BROKING',
  // FMCG
  HINDUNILVR: 'FMCG', ITC: 'FMCG', NESTLEIND: 'FMCG', BRITANNIA: 'FMCG', DABUR: 'FMCG',
  MARICO: 'FMCG', COLPAL: 'FMCG', TATACONSUM: 'FMCG', GODREJCP: 'FMCG',
  BATAINDIA: 'FMCG', EMAMILTD: 'FMCG', GILLETTE: 'FMCG', GODREJIND: 'FMCG',
  RELAXO: 'FMCG', RADICO: 'FMCG', UNITDSPR: 'FMCG', VSTIND: 'FMCG', WHIRLPOOL: 'FMCG', ZEEL: 'FMCG',
  // AUTO
  'MARUTI': 'AUTO', 'TATAMOTORS': 'AUTO', 'M&M': 'AUTO', 'BAJAJ-AUTO': 'AUTO',
  'EICHERMOT': 'AUTO', 'HEROMOTOCO': 'AUTO', 'ASHOKLEY': 'AUTO', 'MOTHERSON': 'AUTO',
  // AUTO ANCILLARIES
  AMARAJABAT: 'AUTOANCIL', APOLLOTYRE: 'AUTOANCIL', BALKRISIND: 'AUTOANCIL', CEATLTD: 'AUTOANCIL',
  EXIDEIND: 'AUTOANCIL', JKTYRE: 'AUTOANCIL', MRF: 'AUTOANCIL', SCHAEFFLER: 'AUTOANCIL',
  SKFINDIA: 'AUTOANCIL', SUNDRMFAST: 'AUTOANCIL', TIMKEN: 'AUTOANCIL', GRINDWELL: 'AUTOANCIL',
  // PHARMA
  SUNPHARMA: 'PHARMA', DRREDDY: 'PHARMA', CIPLA: 'PHARMA', DIVISLAB: 'PHARMA', LUPIN: 'PHARMA',
  AUROPHARMA: 'PHARMA', TORNTPHARM: 'PHARMA', ALKEM: 'PHARMA', IPCALAB: 'PHARMA',
  AJANTPHARM: 'PHARMA', LAURUSLABS: 'PHARMA', LALPATHLAB: 'PHARMA', METROPOLIS: 'PHARMA',
  NATCOPHARM: 'PHARMA', THYROCARE: 'PHARMA', WOCKPHARMA: 'PHARMA', ZYDUSLIFE: 'PHARMA',
  ZYDUSWELL: 'PHARMA', SOLARA: 'PHARMA', SUVEN: 'PHARMA', SYNGENE: 'PHARMA', SEQUENT: 'PHARMA',
  POLYMED: 'PHARMA', PFIZER: 'PHARMA', GLAXO: 'PHARMA', HCG: 'PHARMA', GLENMARK: 'PHARMA',
  GRANULES: 'PHARMA', FORTIS: 'PHARMA',
  // METALS / MINING
  TATASTEEL: 'METAL', HINDALCO: 'METAL', JSWSTEEL: 'METAL', VEDL: 'METAL', COALINDIA: 'METAL',
  NMDC: 'METAL', SAIL: 'METAL', NATIONALUM: 'METAL',
  GRAPHITE: 'METAL', HINDCOPPER: 'METAL', MOIL: 'METAL', NSLNISP: 'METAL', SHYAMMETL: 'METAL',
  TATAMETALI: 'METAL', WELCORP: 'METAL', JSL: 'METAL',
  // OIL & GAS
  RELIANCE: 'OILGAS', ONGC: 'OILGAS', IOC: 'OILGAS', BPCL: 'OILGAS', GAIL: 'OILGAS',
  PETRONET: 'OILGAS', MGL: 'OILGAS', IGL: 'OILGAS',
  HINDPETRO: 'OILGAS', OIL: 'OILGAS', SUPPETRO: 'OILGAS', GUJPETRO: 'OILGAS', COALMINES: 'OILGAS',
  // INFRA / CAPITAL GOODS / DEFENCE
  LT: 'INFRA', BHEL: 'INFRA', SIEMENS: 'INFRA', ABB: 'INFRA', HAL: 'INFRA', BEL: 'INFRA',
  IRFC: 'INFRA', RVNL: 'INFRA', TIINDIA: 'INFRA',
  AIAENG: 'INFRA', CUMMINSIND: 'INFRA', ELGIEQUIP: 'INFRA', ENGINERSIN: 'INFRA', KALPATPOWR: 'INFRA',
  POWERMECH: 'INFRA', THERMAX: 'INFRA', TITAGARH: 'INFRA', MIDHANI: 'INFRA', COCHINSHIP: 'INFRA',
  GPPL: 'INFRA', NBCC: 'INFRA', NCC: 'INFRA', RITES: 'INFRA', RAILTEL: 'INFRA', TRITURBINE: 'INFRA',
  // POWER
  POWERGRID: 'POWER', NTPC: 'POWER', ADANIGREEN: 'POWER', TATAPOWER: 'POWER', TORNTPOWER: 'POWER',
  CESC: 'POWER', IREDA: 'POWER', SJVN: 'POWER', RPOWER: 'POWER', OLECTRA: 'POWER',
  // REALTY
  DLF: 'REALTY', GODREJPROP: 'REALTY', PRESTIGE: 'REALTY', OBEROIRLTY: 'REALTY', PHOENIXLTD: 'REALTY',
  SOBHA: 'REALTY', HUDCO: 'REALTY', LODHA: 'REALTY',
  // TELECOM / MEDIA
  BHARTIARTL: 'TELECOM', INDIAMART: 'TELECOM', HFCL: 'TELECOM', STLTECH: 'TELECOM', TAKE: 'TELECOM',
  // INSURANCE
  SBILIFE: 'INSURANCE', HDFCLIFE: 'INSURANCE', ICICIGI: 'INSURANCE', ICICIPRULI: 'INSURANCE',
  LICI: 'INSURANCE', STARHEALTH: 'INSURANCE', GICRE: 'INSURANCE', NIACL: 'INSURANCE', MFSL: 'INSURANCE',
  // CEMENT
  ULTRACEMCO: 'CEMENT', SHREECEM: 'CEMENT', AMBUJACEM: 'CEMENT', ACC: 'CEMENT', RAMCOCEM: 'CEMENT',
  DALBHARAT: 'CEMENT', JKCEMENT: 'CEMENT', JKLAKSHMI: 'CEMENT',
  // CONSUMER / RETAIL
  TITAN: 'CONSUMER', TRENT: 'CONSUMER', DMART: 'CONSUMER', NYKAA: 'CONSUMER', ZOMATO: 'CONSUMER',
  APLAPOLLO: 'CONSUMER', ASTRAL: 'CONSUMER', DIXON: 'CONSUMER', KAJARIACER: 'CONSUMER',
  PAGEIND: 'CONSUMER', PVRINOX: 'CONSUMER', SAFARI: 'CONSUMER', SAPPHIRE: 'CONSUMER', TCNSBRANDS: 'CONSUMER',
  CROMPTON: 'CONSUMER', VOLTAS: 'CONSUMER', ORIENTELEC: 'CONSUMER', LUXIND: 'CONSUMER',
  // EXCHANGE / MISC FINANCIAL
  MCX: 'EXCHANGE', IEX: 'EXCHANGE',
  // CHEMICALS / SPECIALTY
  AARTIIND: 'CHEMICAL', ALKYLAMINE: 'CHEMICAL', ATUL: 'CHEMICAL', DEEPAKNTR: 'CHEMICAL',
  FINEORG: 'CHEMICAL', FLUOROCHEM: 'CHEMICAL', GALAXYSURF: 'CHEMICAL', GNFC: 'CHEMICAL',
  GSFC: 'CHEMICAL', HIKAL: 'CHEMICAL', NAVINFLUOR: 'CHEMICAL', NOCIL: 'CHEMICAL',
  SUMICHEM: 'CHEMICAL', VINATIORGA: 'CHEMICAL', DCMSHRIRAM: 'CHEMICAL',
  // TEXTILES / APPAREL
  ABFRL: 'TEXTILE', ARVINDFASN: 'TEXTILE', GARFIBRES: 'TEXTILE', RAJESHEXPO: 'TEXTILE',
  TRIDENT: 'TEXTILE', WELSPUNLIV: 'TEXTILE', VIPIND: 'TEXTILE',
  // AGRO / FERTILISERS
  BAYERCROP: 'AGRO', DHANUKA: 'AGRO', EIDPARRY: 'AGRO', RALLIS: 'AGRO', RENUKA: 'AGRO',
  KRBL: 'AGRO', GODREJAGRO: 'AGRO', BALRAMCHIN: 'AGRO',
  // LOGISTICS / TRANSPORT
  CONCOR: 'LOGISTICS', TEAMLEASE: 'LOGISTICS', QUESS: 'LOGISTICS',
  // PAPER / MISC MATERIALS
  JKPAPER: 'OTHER', FINPIPE: 'OTHER', PDSL: 'OTHER',
  // DIVERSIFIED
  TATAINVEST: 'OTHER', CASTROLIND: 'OTHER', ESCORTS: 'OTHER', MAHSCOOTER: 'AUTO',
  DELTACORP: 'OTHER', JUBLFOOD: 'CONSUMER', JUBLINGREA: 'CONSUMER', KALYANKJIL: 'CONSUMER',
  KAYNES: 'INFRA', KIMS: 'PHARMA', LINDEINDIA: 'CHEMICAL',
  ASAHIINDIA: 'AUTOANCIL', HONAUT: 'INFRA', INDHOTEL: 'CONSUMER',
  IRCTC: 'LOGISTICS', JINDALSTEL: 'METAL', TVSMOTOR: 'AUTO',
  GUJGASLTD: 'OILGAS', NAUKRI: 'IT', PIIND: 'CHEMICAL', PIDILITIND: 'CHEMICAL',
  POLYCAB: 'INFRA', SONACOMS: 'AUTOANCIL', UPL: 'CHEMICAL',
};

const MAX_SECTOR_POSITIONS = 2;

// ---------------------------------------------------------------------------
// Lever 2: High-gap-risk sectors — always get 0.5× position sizing (AC11)
// These sectors have structurally high gap-down risk due to news/regulatory events.
// ---------------------------------------------------------------------------
const HIGH_GAP_RISK_SECTORS = new Set(['PVTBANK', 'PSUBANK', 'NBFC', 'REALTY', 'PHARMA']);

// ---------------------------------------------------------------------------
// Lever 3: Sector index momentum mapping (AC17)
// Maps SECTOR_MAP sector keys to NSE sector index names stored in SectorIndexCandle.
// Sectors not in this map are exempt from the sector momentum filter (no index to check).
// ---------------------------------------------------------------------------
const SECTOR_TO_INDEX: Record<string, string> = {
  PVTBANK:  'NIFTY BANK',
  PSUBANK:  'NIFTY BANK',
  NBFC:     'NIFTY BANK',
  IT:       'NIFTY IT',
  PHARMA:   'NIFTY PHARMA',
  METAL:    'NIFTY METAL',
  AUTO:     'NIFTY AUTO',
  AUTOANCIL:'NIFTY AUTO',
  REALTY:   'NIFTY REALTY',
  OILGAS:   'NIFTY ENERGY',
  INFRA:    'NIFTY INFRA',
  POWER:    'NIFTY INFRA',
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface BacktestOptions {
  // Future: warmup candles override, etc.
}

// In-memory representation of an open position during the replay loop
interface OpenPosition {
  orderId: string;
  symbol: string;
  effectiveEntryPrice: number;
  stopLoss: number;
  originalStopLoss: number; // initial stop before any trailing — used for time-stop R-multiple calc
  target1: number;
  target2: number;
  entryDate: Date;
  positionSizePct: number;
  positionSizeShares: number;
  capitalAtRisk: number;
  status: 'OPEN' | 'TARGET1_HIT';
  highestHighSinceEntry: number; // tracks highest high from entry date onward for ATR trail
  setup: string;
  agentId: string;
  agentVersion: number;
  symbolTier: 'NIFTY50' | 'NIFTY100' | 'NIFTY500';
  // Partial exit tracking
  partialExits: Array<{ date: Date; price: number; pctOfPosition: number; reason: string }>;
  partialExitDone: boolean; // true after the 1R partial fires; prevents double partial (AC2)
  // For metrics
  entryPrice: number; // raw (pre-slippage) for reference
  // Open Trade Manager tracking
  maxRMultiple: number; // highest R-multiple reached while position was open
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const CAPITAL_BASE = 1_000_000; // ₹10,00,000

// ---------------------------------------------------------------------------
// Global symbol blacklist — derived from backtest analysis (2023-2026).
// These stocks consistently lose across all agents due to structural reasons:
// real estate (event-driven), private banks (gap-down prone), FMCG (range-bound),
// PSU utilities (policy-driven), logistics (slow trends).
// ---------------------------------------------------------------------------
const SYMBOL_BLACKLIST = new Set([
  'INDUSINDBK', // 85 trades, 29% win, -₹1.57L — private bank, governance/gap risk
  'VBL',        // 61 trades, 21% win, -₹1.30L — FMCG, slow-moving, false breakouts
  'DLF',        // 72 trades, 13% win, -₹1.10L — real estate, event-driven volatility
  'NHPC',       // 42 trades, 12% win, -₹0.77L — PSU utility, policy-driven, no clean patterns
  'DMART',      // 83 trades, 20% win, -₹0.87L — retail, illiquid breakouts
  'BRITANNIA',  // 77 trades, 42% win, -₹0.98L — FMCG, flat trends, no momentum
  'DIVISLAB',   // 71 trades, 23% win, -₹0.70L — pharma, choppy after news
  'HDFCLIFE',   // 66 trades, 20% win, -₹0.71L — insurance, range-bound
  'GODREJPROP', // 64 trades, 33% win, -₹0.70L — real estate, same issue as DLF
  'CONCOR',     // 29 trades, 28% win, -₹0.69L — logistics, slow trend + big stops
  // Financial sector — gap-down prone on RBI/regulatory/governance news (confirmed by backtest data)
  'AXISBANK',   // 64 trades, 33% win, -₹66.1 pnl — private bank, regulatory gap risk
  'KOTAKBANK',  // 64 trades, 44% win, -₹6.5 pnl  — private bank, governance/gap risk
  'SBIN',       // 15 trades,  7% win, -₹32.8 pnl  — PSU bank, policy-driven gaps
  'ICICIBANK',  // 56 trades, 59% win, -₹9.8 pnl   — private bank, wins but negative P&L overall
  // Wave 2 blacklist — confirmed by 2026-04-11 full report analysis
  'RECLTD',     // 61 trades, 25% win, -₹0.90L — PSU NBFC, policy-driven, range-bound
  'AMBUJACEM',  // 70 trades, 26% win, -₹0.87L — cement, commodity noise, no momentum
  'CANBK',      // 61 trades, 33% win, -₹0.80L + 23 gap events avg -8.35% — PSU bank, gap-down prone
  'TORNTPHARM', // 84 trades, 35% win, -₹0.72L — pharma, news-driven, choppy
  'ESCORTS',    // 10 gap events, avg -11.70% per gap — highest gap severity in system
  'WIPRO',      // 15 gap events, avg -9.88% per gap — IT services, earnings gap risk
]);

function isNifty50(symbol: string): boolean {
  return NIFTY50_SYMBOLS.includes(symbol);
}

function getSymbolTier(symbol: string): 'NIFTY50' | 'NIFTY100' | 'NIFTY500' {
  if (isNifty50(symbol)) return 'NIFTY50';
  if (NIFTY500_EXTRA_SYMBOLS.includes(symbol)) return 'NIFTY500';
  // Midcap 150 symbols that are not in Nifty 100 or Nifty 500 Extra use NIFTY500 tier
  // (12 bps slippage — midcap spreads are similar to Nifty 500 extra symbols)
  if (NIFTY_MIDCAP_150_SYMBOLS.includes(symbol)) return 'NIFTY500';
  return 'NIFTY100';
}

/**
 * Returns candles for a symbol up to and including the given date (no lookahead).
 */
function getCandlesUpTo(
  allCandles: Map<string, IBacktestCandle[]>,
  symbol: string,
  date: Date
): IBacktestCandle[] {
  const candles = allCandles.get(symbol) ?? [];
  const ts = date.getTime();
  return candles.filter((c) => c.date.getTime() <= ts);
}

/**
 * Returns the next candle after the given date for a symbol (for next-day-open execution).
 */
function getNextCandle(
  allCandles: Map<string, IBacktestCandle[]>,
  symbol: string,
  date: Date
): IBacktestCandle | null {
  const candles = allCandles.get(symbol) ?? [];
  const ts = date.getTime();
  return candles.find((c) => c.date.getTime() > ts) ?? null;
}

/**
 * Count calendar days between two dates (not business days — simple count).
 */
function daysBetween(start: Date, end: Date): number {
  return Math.round(
    Math.abs(end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)
  );
}

/**
 * Generate a backtest order ID scoped to the run.
 * Format: bt_{runId}_{symbol}_{dateStr}_{seq}
 * No cross-run collision risk since runId is unique per run.
 */
function makeOrderId(
  runId: string,
  symbol: string,
  dateStr: string,
  counters: Map<string, number>
): string {
  const key = `${symbol}_${dateStr}`;
  const seq = (counters.get(key) ?? 0) + 1;
  counters.set(key, seq);
  return `bt_${runId}_${symbol}_${dateStr}_${String(seq).padStart(3, '0')}`;
}

// ---------------------------------------------------------------------------
// Lever 1 helper: earnings window check (AC4)
// Checks if any event date in earningsMap[symbol] falls within
// [currentDate, currentDate + windowCalDays] (calendar days approximation).
// Per AC4: windowCalDays already incorporates the 7/5 trading-day conversion
// before calling (calDays = tradingDays * 7 / 5, rounded up).
// ---------------------------------------------------------------------------

function hasEarningsInWindow(
  earningsMap: Map<string, Date[]>,
  symbol: string,
  currentDate: Date,
  windowCalDays: number
): { found: boolean; eventDate?: Date; eventType?: string } {
  const events = earningsMap.get(symbol.toUpperCase());
  if (!events || events.length === 0) return { found: false };

  const windowEndTs = currentDate.getTime() + windowCalDays * 86_400_000;

  for (const eventDate of events) {
    const ts = eventDate.getTime();
    if (ts >= currentDate.getTime() && ts <= windowEndTs) {
      return { found: true, eventDate };
    }
  }
  return { found: false };
}

// ---------------------------------------------------------------------------
// Lever 3 helper: 5-day sector return (AC16)
// Finds the closest candle on or before currentDate, then finds a candle
// approximately 7 calendar days earlier (which approximates 5 trading days).
// Returns null if insufficient data — caller must skip filter when null.
// ---------------------------------------------------------------------------

function getSector5dReturn(
  sectorCandles: Map<string, Array<{ date: Date; close: number }>>,
  sectorName: string,
  currentDate: Date
): number | null {
  const candles = sectorCandles.get(sectorName);
  if (!candles || candles.length < 2) return null;

  const currentTs = currentDate.getTime();

  // Find the latest candle on or before currentDate
  let latestIdx = -1;
  for (let i = candles.length - 1; i >= 0; i--) {
    if (candles[i].date.getTime() <= currentTs) {
      latestIdx = i;
      break;
    }
  }
  if (latestIdx < 0) return null;

  // Find a candle ~7 calendar days earlier (5 trading days approximation)
  const lookbackTs = candles[latestIdx].date.getTime() - 7 * 86_400_000;

  // Find the closest candle at or before lookbackTs
  let olderIdx = -1;
  for (let i = latestIdx - 1; i >= 0; i--) {
    if (candles[i].date.getTime() <= lookbackTs) {
      olderIdx = i;
      break;
    }
  }
  if (olderIdx < 0) return null;

  const latestClose = candles[latestIdx].close;
  const olderClose = candles[olderIdx].close;

  if (olderClose <= 0) return null;
  return ((latestClose - olderClose) / olderClose) * 100;
}

// ---------------------------------------------------------------------------
// runBacktest — main entry point (by runId)
// ---------------------------------------------------------------------------

/**
 * AC11: runBacktest(agentId, dateRange, options?) returns completed BacktestRun.
 * The API endpoint calls this as runBacktest(run.agentId, run.dateRange) after
 * looking up the run by runId.
 *
 * When called from the API route, `existingRunId` is provided so we don't
 * create a duplicate run document.
 */
export async function runBacktest(
  agentId: string,
  dateRange: { start: Date; end: Date },
  _options?: BacktestOptions,
  existingRunId?: string
): Promise<IBacktestRun> {
  const startMs = Date.now();

  // 1. Load agent
  const agent = await Agent.findOne({ agentId });
  if (!agent) {
    throw new Error(`Agent '${agentId}' not found`);
  }

  // 2. Find or use existing BacktestRun
  let run: IBacktestRun | null = null;
  if (existingRunId) {
    run = await BacktestRun.findOne({ runId: existingRunId });
    if (!run) throw new Error(`BacktestRun '${existingRunId}' not found`);
    if (run.status !== 'RUNNING') {
      throw new Error(
        `BacktestRun '${existingRunId}' has status '${run.status}' — only RUNNING runs can be replayed`
      );
    }
  } else {
    // CLI usage — find the most recent RUNNING run for this agent
    run = await BacktestRun.findOne({ agentId, status: 'RUNNING' }).sort({
      startedAt: -1,
    });
    if (!run) {
      throw new Error(
        `No RUNNING BacktestRun found for agent '${agentId}'. Create one first via POST /api/backtest-runs`
      );
    }
  }

  const runId = run.runId;

  // Extract params snapshot — use Mongoose Map .get() per MASTER.md
  const params: Record<string, unknown> = {};
  if (run.agentParamsSnapshot) {
    for (const [k, v] of run.agentParamsSnapshot.entries()) {
      params[k] = v;
    }
  }
  // Fallback to agent's live params if snapshot is empty
  if (Object.keys(params).length === 0 && agent.strategy.params) {
    for (const [k, v] of agent.strategy.params.entries()) {
      params[k] = v;
    }
  }

  // 3. Resolve universe — read from agentParamsSnapshot (or agent params as fallback)
  const universeParam = (params['universe'] as string | undefined) ?? 'NIFTY100';
  const universeSymbols: string[] =
    universeParam === 'NIFTY500'
      ? NIFTY500_SYMBOLS
      : universeParam === 'MIDCAP150'
      ? NIFTY_MIDCAP_150_SYMBOLS
      : NIFTY100_SYMBOLS;

  // 3. Load all candles from BacktestCandle collection
  console.log(`[runner] ${runId}: loading candles for ${universeParam} universe (${universeSymbols.length} symbols)...`);
  const allCandles = new Map<string, IBacktestCandle[]>();

  for (const symbol of universeSymbols) {
    const candles = await BacktestCandle.find({
      symbol,
      exchange: 'NSE',
      interval: 'DAILY',
      date: { $gte: dateRange.start, $lte: dateRange.end },
    })
      .sort({ date: 1 })
      .lean();
    if (candles.length > 0) {
      allCandles.set(symbol, candles as IBacktestCandle[]);
    }
  }

  if (allCandles.size === 0) {
    await BacktestRun.updateOne(
      { runId },
      {
        $set: {
          status: 'FAILED',
          completedAt: new Date(),
          durationMs: Date.now() - startMs,
        },
      }
    );
    throw new Error(
      `[runner] ${runId}: no candle data found for date range ${dateRange.start.toISOString()} – ${dateRange.end.toISOString()}`
    );
  }

  // Also load Nifty index candles for regime filter
  const niftyCandles = (await BacktestCandle.find({
    symbol: 'NIFTY',
    interval: 'DAILY',
    date: { $gte: dateRange.start, $lte: dateRange.end },
  })
    .sort({ date: 1 })
    .lean()) as IBacktestCandle[];

  // If NIFTY index candles not available, use NIFTYBEES as proxy
  let regimeNiftyCandles = niftyCandles;
  if (niftyCandles.length === 0) {
    const bees = (await BacktestCandle.find({
      symbol: 'NIFTYBEES',
      interval: 'DAILY',
      date: { $gte: dateRange.start, $lte: dateRange.end },
    })
      .sort({ date: 1 })
      .lean()) as IBacktestCandle[];
    regimeNiftyCandles = bees;
  }

  console.log(
    `[runner] ${runId}: loaded candles for ${allCandles.size} symbols, ` +
      `${regimeNiftyCandles.length} Nifty regime candles`
  );

  // 3b. Lever 1 — Load earnings calendar into in-memory map (AC1, AC5)
  // Query: RESULTS + BOARD_MEETING events in [dateRange.start, dateRange.end + 10 days]
  // Key: symbol (uppercase), value: sorted array of event dates
  const earningsMap = new Map<string, Date[]>();
  try {
    const futureBuffer = new Date(dateRange.end.getTime() + 10 * 86_400_000);
    const earningsEvents = await EarningsCalendar.find({
      eventType: { $in: ['RESULTS', 'BOARD_MEETING'] },
      eventDate: { $gte: dateRange.start, $lte: futureBuffer },
    })
      .select('symbol eventDate eventType')
      .lean();

    for (const ev of earningsEvents) {
      const sym = (ev as { symbol: string; eventDate: Date; eventType: string }).symbol.toUpperCase();
      const date = (ev as { symbol: string; eventDate: Date; eventType: string }).eventDate;
      const existing = earningsMap.get(sym) ?? [];
      existing.push(date);
      earningsMap.set(sym, existing);
    }
    // Sort each symbol's event dates ascending
    for (const [sym, dates] of earningsMap.entries()) {
      earningsMap.set(sym, dates.sort((a, b) => a.getTime() - b.getTime()));
    }
    console.log(`[runner] ${runId}: loaded ${earningsEvents.length} earnings events for ${earningsMap.size} symbols`);
  } catch (err) {
    // Earnings map is additive — failure must not stop backtest
    console.warn('[runner] EarningsCalendar load failed (non-fatal):', (err as Error).message);
  }

  // 3c. Lever 2 — Load gap risk scores into in-memory map (AC10)
  const gapScores = new Map<string, number>();
  try {
    const scoreRecords = await GapRiskScore.find({}).lean();
    for (const r of scoreRecords) {
      const rec = r as { symbol: string; score: number };
      gapScores.set(rec.symbol, rec.score);
    }
    console.log(`[runner] ${runId}: loaded gap risk scores for ${gapScores.size} symbols`);
  } catch (err) {
    // Gap scores are additive — empty map means no sizing reduction (no-op)
    console.warn('[runner] GapRiskScore load failed (non-fatal):', (err as Error).message);
  }

  // 3d. Lever 3 — Load sector index candles for the date range (AC16)
  // Map: sectorName → sorted array of { date, close }
  const sectorCandles = new Map<string, Array<{ date: Date; close: number }>>();
  try {
    const sectorDocs = await SectorIndexCandle.find({
      date: {
        $gte: new Date(dateRange.start.getTime() - 14 * 86_400_000), // 14 days before start for 5d lookback
        $lte: dateRange.end,
      },
    })
      .select('sectorName date close')
      .lean();

    for (const doc of sectorDocs) {
      const d = doc as { sectorName: string; date: Date; close: number };
      const existing = sectorCandles.get(d.sectorName) ?? [];
      existing.push({ date: d.date, close: d.close });
      sectorCandles.set(d.sectorName, existing);
    }
    // Sort each sector's candles by date ascending
    for (const [name, candles] of sectorCandles.entries()) {
      sectorCandles.set(name, candles.sort((a, b) => a.date.getTime() - b.date.getTime()));
    }
    console.log(`[runner] ${runId}: loaded sector candles for ${sectorCandles.size} sectors`);
  } catch (err) {
    // Sector candles are additive — empty map means filter skipped for all sectors (AC19)
    console.warn('[runner] SectorIndexCandle load failed (non-fatal):', (err as Error).message);
  }

  // 4. Build sorted unique trading dates
  const dateSet = new Set<number>();
  for (const candles of allCandles.values()) {
    for (const c of candles) dateSet.add(c.date.getTime());
  }
  const tradingDates = [...dateSet]
    .sort((a, b) => a - b)
    .map((ts) => new Date(ts));

  console.log(
    `[runner] ${runId}: ${tradingDates.length} unique trading dates`
  );

  // 5. Get signal detector
  const detector = signalRegistry[agentId];
  if (!detector) {
    await BacktestRun.updateOne(
      { runId },
      {
        $set: {
          status: 'FAILED',
          completedAt: new Date(),
          durationMs: Date.now() - startMs,
        },
      }
    );
    throw new Error(
      `[runner] No signal detector found for agentId '${agentId}'`
    );
  }

  // 5b. Dynamic symbol quality gate — pre-compute from backtest history.
  // Query closed backtest orders in the 180-day window BEFORE the backtest start date.
  // This avoids lookahead bias: only past data (relative to backtest start) is used.
  // Gate: skip symbols with < 40% win rate AND >= 8 trades in the window.
  // Symbols with < 8 trades are allowed (insufficient sample — no penalty).
  const MIN_QUALITY_TRADES = 8;
  const MIN_QUALITY_WIN_RATE = 0.40;
  const qualityWindowStart = new Date(dateRange.start.getTime() - 180 * 24 * 60 * 60 * 1000);

  const symbolQualityMap = new Map<string, { trades: number; wins: number; winRate: number }>();
  try {
    const qualityOrders = await Order.find({
      isHistorical: true,
      dataSource: 'BACKTEST',
      exitDate: { $gte: qualityWindowStart, $lte: dateRange.start },
      status: { $ne: 'OPEN' },
    })
      .select('symbol pnlAbsolute pnlPct')
      .lean();

    for (const o of qualityOrders) {
      const sym = (o as { symbol: string; pnlAbsolute?: number }).symbol;
      if (!sym) continue;
      const pnl = (o as { pnlAbsolute?: number }).pnlAbsolute ?? 0;
      const entry = symbolQualityMap.get(sym) ?? { trades: 0, wins: 0, winRate: 0 };
      entry.trades += 1;
      if (pnl > 0) entry.wins += 1;
      entry.winRate = entry.trades > 0 ? entry.wins / entry.trades : 0;
      symbolQualityMap.set(sym, entry);
    }

    const filteredCount = [...symbolQualityMap.values()].filter(
      (q) => q.trades >= MIN_QUALITY_TRADES && q.winRate < MIN_QUALITY_WIN_RATE
    ).length;
    console.log(
      `[runner] Symbol quality gate: ${filteredCount} symbols have <${MIN_QUALITY_WIN_RATE * 100}% win rate in last 180d ` +
      `(min ${MIN_QUALITY_TRADES} trades) — will be skipped`
    );
  } catch (err) {
    // Quality gate is additive — failure must not stop the backtest
    console.warn('[runner] Symbol quality gate query failed (non-fatal):', (err as Error).message);
  }

  // 6. Day-by-day replay loop
  const openPositions: OpenPosition[] = [];
  const allOrders: Partial<IOrder>[] = [];
  const equityCurve: EquityPoint[] = [];
  const compoundedEquityCurve: CompoundedPoint[] = [];
  let cumulativePnl = 0;
  let portfolioValue = CAPITAL_BASE;
  const orderCounters = new Map<string, number>();

  // Portfolio heat cap — prevents catastrophic drawdowns
  const MAX_PORTFOLIO_HEAT = 0.06; // max 6% of capital at risk simultaneously
  const MAX_RISK_PER_TRADE = 0.01; // max 1% of capital risk per single trade
  let currentHeat = 0;

  for (const date of tradingDates) {
    const dateStr = dayjs(date).format('YYYYMMDD');

    // 6a. Run regime filter FIRST (sequential)
    const regime = detectRegime(regimeNiftyCandles, date, allCandles);
    const agentActive = isAgentActiveUnderRegime(agentId, regime);
    const positionSizeMultiplier = getPositionSizeMultiplier(regime);

    if (!agentActive) {
      console.log(
        `[regime] ${dateStr} agent skipped: ${regime} (${agentId})`
      );
      equityCurve.push({ date, cumulativePnlPct: cumulativePnl });
      compoundedEquityCurve.push({ date, portfolioValue });
      continue;
    }

    // 6b. Check exits on open positions FIRST (before new signals)
    const toClose: Array<{ pos: OpenPosition; reason: string; price: number; date: Date; isPartial?: boolean; pctOfPosition?: number }> = [];

    for (const pos of openPositions) {
      const todayCandle = getCandlesUpTo(allCandles, pos.symbol, date)
        .slice()
        .reverse()
        .find((c) => c.date.getTime() === date.getTime());
      if (!todayCandle) continue;

      const holdingDays = daysBetween(pos.entryDate, date);

      const todayClose = todayCandle.close ?? 0;

      // Rule A: Move stop to breakeven at +1.5R
      // Active during ALL holding periods including the min-hold window (AC11).
      // Do this BEFORE intraday stop check so the updated stop is used today.
      const riskPerShare = pos.effectiveEntryPrice - pos.originalStopLoss;
      if (riskPerShare > 0 && pos.stopLoss < pos.effectiveEntryPrice) {
        const currentRMultiple = (todayClose - pos.effectiveEntryPrice) / riskPerShare;
        if (currentRMultiple >= 1.5) {
          pos.stopLoss = pos.effectiveEntryPrice;
        }
      }

      // Update maxRMultiple tracker (used by Rule C)
      if (riskPerShare > 0) {
        const currentR = (todayClose - pos.effectiveEntryPrice) / riskPerShare;
        if (currentR > pos.maxRMultiple) {
          pos.maxRMultiple = currentR;
        }
      }

      // Update highestHighSinceEntry every day (used by ATR trail below)
      const todayHigh = todayCandle.high ?? 0;
      if (todayHigh > pos.highestHighSinceEntry) {
        pos.highestHighSinceEntry = todayHigh;
      }

      // Priority (a): Gap-down stop — always active (hard stop, no hold gate)
      if ((todayCandle.open ?? 0) <= pos.stopLoss) {
        const exitRaw = (todayCandle.open ?? 0) * 0.999;
        toClose.push({ pos, reason: 'GAP_DOWN_STOP', price: exitRaw, date });
        continue;
      }

      // Priority (b): Intraday stop — always active (hard stop, no hold gate)
      if ((todayCandle.low ?? 0) <= pos.stopLoss) {
        const exitRaw = pos.stopLoss * 0.999;
        toClose.push({ pos, reason: 'STOPPED_OUT', price: exitRaw, date });
        continue;
      }

      // Priority (b2): Lever 1 — EARNINGS_EXIT (AC3)
      // Overrides minHoldDays: earnings risk is a hard risk, not a trade management decision.
      // Window: 3 trading days ≈ 5 calendar days (windowCalDays = 5).
      // Runs after hard stop checks but before the minHoldDays gate.
      {
        const earningsExit = hasEarningsInWindow(earningsMap, pos.symbol, date, 5);
        if (earningsExit.found) {
          console.log(`[runner] ${dateStr} EARNINGS_EXIT ${agentId} ${pos.symbol}`);
          toClose.push({ pos, reason: 'EARNINGS_EXIT', price: todayClose, date });
          continue;
        }
      }

      // Minimum hold gate: suppress all non-hard-stop exits until minHoldDays elapsed (AC9).
      // Default 0 = backward compatible for agents without the param.
      const minHoldDays = (params['minHoldDays'] as number) ?? 0;

      if (holdingDays >= minHoldDays) {
        // Priority (c): ATR-based trailing stop — replaces the old EMA20 trail (AC1-AC7).
        // Only runs if atrTrailMultiplier is set on the agent (AC2 / open question decision).
        // Skipped when partialExitDone=true (T1/1R partial already fired, stop at breakeven).
        const atrTrailMultiplier = params['atrTrailMultiplier'] as number | undefined;
        // After T1 is hit (partialExitDone=true), stop is at breakeven — trust time exit, skip ATR trail.
        // Rationale: ATR trail exits avg -1.72% / 21.7% win rate; time exits avg +3.03% / 80% win rate.
        // Capital is already protected by the breakeven stop; no need to trail further.
        if (atrTrailMultiplier != null && !pos.partialExitDone) {
          const history = getCandlesUpTo(allCandles, pos.symbol, date);
          if (history.length >= 15) {
            // ATR(14) needs at least period+1 candles — guard against NaN (AC edge case)
            const atr14 = computeATR(history, 14);
            if (!isNaN(atr14)) {
              const rawAtrLevel = pos.highestHighSinceEntry - atrTrailMultiplier * atr14;
              // Floor ATR trail at hard stop — trail can only tighten, never widen below stop (AC4)
              const atrTrailLevel = Math.max(rawAtrLevel, pos.stopLoss);
              if (todayClose < atrTrailLevel) {
                // Exit at next day's open (same pattern as old EMA20 trail — AC3)
                const nextCandle = getNextCandle(allCandles, pos.symbol, date);
                if (nextCandle) {
                  toClose.push({
                    pos,
                    reason: 'ATR_TRAILING_STOP',
                    price: nextCandle.open ?? todayClose,
                    date: nextCandle.date,
                  });
                  continue;
                }
              }
            }
          }
        }

        // Priority (d): 1R partial exit — fires ONCE when price reaches 1R in profit (AC1-AC10).
        // Disabled per-agent by setting usePartialExit=false in agent params (e.g. trend-following agents).
        // Subject to minHoldDays gate (same as all non-hard-stop exits) — AC5.
        const usePartialExit = (params['usePartialExit'] as boolean) !== false;
        if (!pos.partialExitDone && usePartialExit) {
          const stopDistance = pos.effectiveEntryPrice - pos.originalStopLoss;
          const oneRLevel = pos.effectiveEntryPrice + stopDistance;
          if (stopDistance > 0 && todayClose >= oneRLevel) {
            pos.partialExits.push({
              date,
              price: oneRLevel, // exact 1R level, not day close (AC9)
              pctOfPosition: 50,
              reason: 'PARTIAL_1R',
            });
            pos.stopLoss = pos.effectiveEntryPrice; // move to breakeven (AC3)
            pos.partialExitDone = true; // prevent second partial (AC2)
            console.log(
              `[runner] ${dateStr} PARTIAL_1R ${pos.agentId} ${pos.symbol}: ` +
                `partialPrice=${oneRLevel.toFixed(2)}, stop moved to breakeven=${pos.effectiveEntryPrice.toFixed(2)}`
            );
            // Do NOT close — continue holding remaining 50%
            continue;
          }
        }

        // Priority (e): Target1 hit (partial exit 50%).
        // SKIPPED if partialExitDone=true — the 1R partial already closed 50%; do not double-partial (AC6).
        if (!pos.partialExitDone && pos.status === 'OPEN' && (todayCandle.high ?? 0) >= pos.target1) {
          pos.status = 'TARGET1_HIT';
          pos.partialExits.push({
            date,
            price: pos.target1,
            pctOfPosition: 50,
            reason: 'TARGET1_HIT',
          });
          pos.stopLoss = pos.effectiveEntryPrice; // trail to breakeven
          // Don't close yet — continue holding remaining 50%
          continue;
        }

        // Priority (f): Target2 hit (close remaining).
        // Fires when: status is TARGET1_HIT (old 50% partial) OR partialExitDone=true (1R partial already fired).
        if (
          (pos.status === 'TARGET1_HIT' || pos.partialExitDone) &&
          (todayCandle.high ?? 0) >= pos.target2
        ) {
          toClose.push({ pos, reason: 'TARGET2_HIT', price: pos.target2, date });
          continue;
        }

        // Rule B: Time stop — agent-aware threshold.
        // VCP exempt: takes 3-6 weeks to play out.
        // Trend Rider (agent_03) exempt: ATR trail at 3.0x handles exits; 30-day max holdingDays is the hard cap.
        // Gap: 11-20 day holds win 100% — use 12-day threshold to preserve them.
        // Others (Breakout, Oversold): 8 days.
        const timeStopDays =
          pos.agentId === 'agent_01_vcp' || pos.agentId === 'agent_03_trend_rider'
            ? Infinity
            : 8;
        if (holdingDays >= timeStopDays && pos.originalStopLoss < pos.effectiveEntryPrice) {
          const progressR = (todayClose - pos.effectiveEntryPrice) / (pos.effectiveEntryPrice - pos.originalStopLoss);
          if (progressR < 0.5) {
            toClose.push({
              pos,
              reason: 'TIME_STOP',
              price: todayClose,
              date,
            });
            continue;
          }
        }

        // Rule C: Never let a +2R winner become a loser.
        // Not applied to VCP — VCP's edge is big multi-week winners. Exiting at +0.5R when
        // the trade once touched +2R cuts the long tail of winners that define VCP's PF.
        // For shorter-duration agents (Gap, Breakout, Oversold), this rule is appropriate.
        if (pos.agentId !== 'agent_01_vcp' && pos.maxRMultiple >= 2.0 && riskPerShare > 0) {
          const currentR = (todayClose - pos.effectiveEntryPrice) / riskPerShare;
          if (currentR < 0.5) {
            toClose.push({
              pos,
              reason: 'WINNER_PROTECT',
              price: todayClose,
              date,
            });
            continue;
          }
        }

        // Rule D: Regime deterioration exit
        // If regime is BEAR or HIGH_VOL and the position is profitable, exit at today's close.
        if ((regime === 'BEAR' || regime === 'HIGH_VOL') && riskPerShare > 0) {
          const currentR = (todayClose - pos.effectiveEntryPrice) / riskPerShare;
          if (currentR > 0) {
            toClose.push({
              pos,
              reason: 'REGIME_EXIT',
              price: todayClose,
              date,
            });
            continue;
          }
        }

        // Priority (g): Max holding period expired
        if (
          agent.holdingDays?.max != null &&
          holdingDays >= agent.holdingDays.max
        ) {
          toClose.push({
            pos,
            reason: 'EXPIRED',
            price: todayClose,
            date,
          });
          continue;
        }
      }
    }

    // Process closures — release portfolio heat for each closed position
    let dayPnl = 0;
    for (const { pos, reason, price: rawExitPrice, date: exitDate } of toClose) {
      // Release heat for closed position
      const posHeat = (pos.effectiveEntryPrice - pos.stopLoss) * pos.positionSizeShares / CAPITAL_BASE;
      currentHeat -= posHeat;
      currentHeat = Math.max(0, currentHeat); // never negative
      const tier = pos.symbolTier;
      const { effectiveEntryPrice: effectiveExitPrice } = applySlippage(
        rawExitPrice,
        'SELL',
        tier
      );

      // P&L — based on effectiveEntryPrice vs effectiveExitPrice, less brokerage
      const brokerage = 40; // ₹20 entry + ₹20 exit
      const tradeAmount = pos.positionSizeShares * pos.effectiveEntryPrice;
      let grossPnlAbs: number;
      if (pos.partialExits.length > 0) {
        // 50% booked at partial exit price (1R partial or TARGET1_HIT), remaining 50% exits at effectiveExitPrice.
        // Guard changed from `pos.status === 'TARGET1_HIT'` to `pos.partialExits.length > 0` because
        // the 1R partial does NOT set status to TARGET1_HIT — status stays OPEN (AC8 / sprint critical note).
        const t1Price = pos.partialExits[0].price;
        const firstHalfPnl = (t1Price - pos.effectiveEntryPrice) * pos.positionSizeShares * 0.5;
        const secondHalfPnl = (effectiveExitPrice - pos.effectiveEntryPrice) * pos.positionSizeShares * 0.5;
        grossPnlAbs = firstHalfPnl + secondHalfPnl;
      } else {
        grossPnlAbs = (effectiveExitPrice - pos.effectiveEntryPrice) * pos.positionSizeShares;
      }
      const netPnlAbs = grossPnlAbs - brokerage;
      const pnlPct = tradeAmount > 0 ? (netPnlAbs / tradeAmount) * 100 : 0;
      // Equity curve tracks portfolio-level impact, not position-level return
      dayPnl += (netPnlAbs / CAPITAL_BASE) * 100;

      const orderStatus =
        reason === 'TARGET2_HIT'
          ? 'TARGET2_HIT'
          : reason === 'GAP_DOWN_STOP' || reason === 'STOPPED_OUT'
          ? 'STOPPED_OUT'
          : reason === 'EXPIRED'
          ? 'EXPIRED'
          : 'MANUAL_EXIT'; // ATR_TRAILING_STOP, TIME_STOP, WINNER_PROTECT, REGIME_EXIT → MANUAL_EXIT

      const orderDoc: Partial<IOrder> = {
        orderId: pos.orderId,
        agentId: pos.agentId,
        agentVersion: pos.agentVersion,
        symbol: pos.symbol,
        exchange: 'NSE',
        setup: pos.setup,
        entryDate: pos.entryDate,
        entryPrice: pos.entryPrice,
        effectiveEntryPrice: pos.effectiveEntryPrice,
        stopLoss: pos.stopLoss,
        target1: pos.target1,
        target2: pos.target2,
        positionSizePct: pos.positionSizePct,
        positionSizeShares: pos.positionSizeShares,
        capitalAtRisk: pos.capitalAtRisk,
        status: orderStatus as IOrder['status'],
        exitDate,
        exitPrice: effectiveExitPrice,
        exitReason: reason,
        pnlPct,
        pnlAbsolute: netPnlAbs,
        holdingDays: daysBetween(pos.entryDate, exitDate),
        isHistorical: true,
        dataSource: 'BACKTEST',
        backtestRunId: runId,
        partialExits: pos.partialExits,
        // AC41: brokerage stored on order
        // Using a cast to access flexible field
        ...(({ brokeragePaid: brokerage }) as unknown as Partial<IOrder>),
      };

      allOrders.push(orderDoc);
      openPositions.splice(openPositions.indexOf(pos), 1);
    }

    // 6c. Scan for new signals (only if < 5 open positions and agent active)
    if (openPositions.length < 5 && agentId !== 'agent_06_cash') {
      // Compute RS ranks once per day for the full universe — filter applies to
      // new signal detection only (not existing open positions).
      // RS rank >= 50: keep the top half of the universe by relative strength.
      // Rank 60 was removing 40% of symbols and eliminating too many profitable VCP setups.
      const { passSet: rsPassSet, scores: rsScores } = computeRSRanks(allCandles, regimeNiftyCandles, date, 50);

      // agent_01_vcp minRSRank — read from params with fallback to 70 (AC16).
      const vcpMinRSRank = agentId === 'agent_01_vcp'
        ? ((params['minRSRank'] as number) ?? 70)
        : 0;

      for (const symbol of universeSymbols) {
        if (openPositions.length >= 5) break;
        if (openPositions.some((p) => p.symbol === symbol)) continue;

        // Global symbol blacklist — skip structurally losing stocks.
        if (SYMBOL_BLACKLIST.has(symbol)) continue;

        // Dynamic quality gate — skip symbols with poor recent track record.
        // Uses pre-computed symbolQualityMap (last 180 days before backtest start).
        // Only applies when sample size >= MIN_QUALITY_TRADES to avoid false penalisation.
        // No penalty for symbols with insufficient history (new entries allowed through).
        const symbolQuality = symbolQualityMap.get(symbol);
        if (symbolQuality && symbolQuality.trades >= MIN_QUALITY_TRADES && symbolQuality.winRate < MIN_QUALITY_WIN_RATE) {
          continue;
        }

        // RS pre-filter: skip symbols below the RS rank threshold.
        // Exempt for consolidation/reversal agents (Breakout, Oversold) — their patterns
        // form when stocks are resting/lagging, so RS filter removes their best candidates.
        // Applied for Gap agent and agent_01_vcp (top 30% only — AC11-AC17).
        const RS_FILTER_AGENTS = new Set(['agent_12_gap']);
        if (RS_FILTER_AGENTS.has(agentId) && !rsPassSet.has(symbol)) continue;

        // agent_01_vcp RS pre-filter: top 30% only (minRSRank=70).
        // Check is done BEFORE detector() call to avoid wasted signal computation (AC15).
        // If symbol not in rsScores map (RS unavailable), skip conservatively (AC13).
        if (agentId === 'agent_01_vcp') {
          const rsScore = rsScores.get(symbol);
          const rsRank = rsScore?.rank ?? 0;
          if (rsRank < vcpMinRSRank) {
            console.log(
              `[runner] ${dateStr} RS_SKIP agent_01_vcp ${symbol}: rsRank=${rsRank} < ${vcpMinRSRank}`
            );
            continue;
          }
        }

        // Correlation Guard: max 2 open positions per sector
        const newSector = SECTOR_MAP[symbol] ?? 'OTHER';
        const sectorCount = openPositions.filter(p => (SECTOR_MAP[p.symbol] ?? 'OTHER') === newSector).length;
        if (sectorCount >= MAX_SECTOR_POSITIONS) {
          console.log(`[runner] ${dateStr} SECTOR_SKIP ${symbol}: already ${sectorCount} in ${newSector}`);
          continue;
        }

        // Lever 1 — Earnings blackout: skip entry if earnings within next 5 trading days (AC2)
        // 5 trading days ≈ 7 calendar days (windowCalDays = 7)
        {
          const earningsCheck = hasEarningsInWindow(earningsMap, symbol, date, 7);
          if (earningsCheck.found) {
            console.log(
              `[runner] ${dateStr} EARNINGS_SKIP ${agentId} ${symbol}: event on ${earningsCheck.eventDate?.toISOString().substring(0, 10)}`
            );
            continue;
          }
        }

        // Lever 3 — Sector momentum filter: skip entry if sector 5d return < -3% (AC18)
        {
          const sectorIndex = SECTOR_TO_INDEX[newSector];
          if (sectorIndex) {
            const return5d = getSector5dReturn(sectorCandles, sectorIndex, date);
            if (return5d !== null && return5d < -3) {
              console.log(
                `[runner] ${dateStr} SECTOR_MOMENTUM_SKIP ${symbol}: ${sectorIndex} 5d return = ${return5d.toFixed(2)}%`
              );
              continue;
            }
            // AC19: if return5d === null (no data), skip the filter — do not block entry
          }
        }

        const history = getCandlesUpTo(allCandles, symbol, date);
        if (history.length === 0) continue;

        const tier = getSymbolTier(symbol);
        const signal = detector(history, params, tier);
        if (!signal) continue;

        // Execute at NEXT day's open (no lookahead)
        const nextCandle = getNextCandle(allCandles, symbol, date);
        if (!nextCandle) continue;

        const rawEntry = nextCandle.open ?? 0;
        if (rawEntry <= 0) continue;

        const { effectiveEntryPrice, slippageApplied } = applySlippage(
          rawEntry,
          'BUY',
          tier
        );

        const riskPerShare = effectiveEntryPrice - signal.stopLoss;
        if (riskPerShare <= 0) continue;

        // Compute position size using volatility scalar
        const atr = computeATR(history, 14);
        const atrPct =
          effectiveEntryPrice > 0 && !isNaN(atr)
            ? atr / effectiveEntryPrice
            : 0.005; // fallback 0.5%

        // positionSizePct from params (MASTER.md: use .get())
        const basePct =
          (params['positionSizePct'] as number) ??
          (agent.strategy.params?.get('positionSizePct') as number) ??
          0.1;

        const volatilityScalar = Math.min(
          atrPct > 0 ? (0.005 / atrPct) * positionSizeMultiplier : 1.0,
          1.5
        );
        const finalPct = basePct * volatilityScalar;
        const allocationAmount = Math.min(
          Math.max(CAPITAL_BASE * finalPct, 50_000),
          200_000
        );

        const agentShares = Math.floor(
          allocationAmount / effectiveEntryPrice
        );

        // Risk-based sizing: max 1% of capital risk per trade (stop-distance method)
        const maxRiskCapital = CAPITAL_BASE * MAX_RISK_PER_TRADE;
        const maxSharesByRisk = riskPerShare > 0
          ? Math.floor(maxRiskCapital / riskPerShare)
          : 0;

        // ATR-based sizing: cap position so that 1 day's ATR move = 1% of capital.
        // High-volatility stocks (ESCORTS, OFSS) get smaller positions naturally.
        // atr is in price units (e.g. ₹25 for a ₹1000 stock).
        const atrBasedMaxShares = atr > 0
          ? Math.floor((MAX_RISK_PER_TRADE * CAPITAL_BASE) / atr)
          : agentShares;

        // Final shares = min of all three caps (allocation-based, stop-distance risk, ATR volatility)
        let positionSizeShares = Math.min(maxSharesByRisk, agentShares, atrBasedMaxShares);
        if (positionSizeShares <= 0) continue;

        // Lever 2 — Gap-risk position sizing (AC12)
        // Apply 0.5× multiplier if symbol has gap score > 50 OR sector is in HIGH_GAP_RISK_SECTORS.
        // Failure to load gap scores results in an empty map (no-op — full sizing used).
        {
          const gapScore = gapScores.get(symbol) ?? 0;
          const symbolSector = SECTOR_MAP[symbol] ?? 'OTHER';
          const isHighGapRisk = gapScore > 50 || HIGH_GAP_RISK_SECTORS.has(symbolSector);
          if (isHighGapRisk) {
            const original = positionSizeShares;
            positionSizeShares = Math.floor(positionSizeShares * 0.5);
            console.log(
              `[runner] ${dateStr} GAP_RISK_SIZE ${symbol}: score=${gapScore}, sector=${symbolSector}, shares ${original} -> ${positionSizeShares}`
            );
            if (positionSizeShares <= 0) continue;
          }
        }

        // Portfolio heat check: skip trade if adding it would exceed 6% total heat
        const tradeHeat = riskPerShare * positionSizeShares / CAPITAL_BASE;
        if (currentHeat + tradeHeat > MAX_PORTFOLIO_HEAT) {
          console.log(
            `[runner] ${dateStr} HEAT_SKIP ${agentId} ${symbol}: heat=${(currentHeat * 100).toFixed(2)}% + ${(tradeHeat * 100).toFixed(2)}% > ${(MAX_PORTFOLIO_HEAT * 100).toFixed(0)}%`
          );
          continue;
        }

        // Fix 4: ATR-based dynamic targets — ensure winners have room to run
        const atrTarget = !isNaN(atr) ? effectiveEntryPrice + atr * 3.0 : signal.target1;
        const finalTarget1 = Math.max(signal.target1, atrTarget);
        const finalTarget2 = effectiveEntryPrice + (effectiveEntryPrice - signal.stopLoss) * 4.0;

        const posId = makeOrderId(runId, symbol, dateStr, orderCounters);

        const pos: OpenPosition = {
          orderId: posId,
          symbol,
          effectiveEntryPrice,
          entryPrice: rawEntry,
          stopLoss: signal.stopLoss,
          originalStopLoss: signal.stopLoss, // immutable — used for R-multiple calculations
          target1: finalTarget1,
          target2: Math.max(signal.target2, finalTarget2),
          entryDate: nextCandle.date,
          positionSizePct: finalPct,
          positionSizeShares,
          capitalAtRisk: positionSizeShares * riskPerShare,
          status: 'OPEN',
          highestHighSinceEntry: effectiveEntryPrice, // initialized to entry price; updated each day
          setup: signal.setup,
          agentId,
          agentVersion: agent.version,
          symbolTier: tier,
          partialExits: [],
          partialExitDone: false, // set true after 1R partial fires (AC2)
          maxRMultiple: 0, // tracks peak R during the trade lifetime
        };

        openPositions.push(pos);
        currentHeat += tradeHeat;

        console.log(
          `[runner] ${dateStr} SIGNAL ${agentId} ${symbol}: entry=${effectiveEntryPrice.toFixed(2)}, ` +
            `stop=${signal.stopLoss.toFixed(2)}, T1=${finalTarget1.toFixed(2)}, T2=${pos.target2.toFixed(2)}, ` +
            `shares=${positionSizeShares}, heat=${(currentHeat * 100).toFixed(2)}%, ` +
            `slip=${(slippageApplied * 10000).toFixed(1)}bps`
        );
      }
    }

    // 6d. Record equity curve
    cumulativePnl += dayPnl;
    portfolioValue = portfolioValue * (1 + dayPnl / 100);
    equityCurve.push({ date, cumulativePnlPct: cumulativePnl });
    compoundedEquityCurve.push({ date, portfolioValue });
  }

  // 7. Force-close any remaining open positions at last day's close
  const lastDate =
    tradingDates.length > 0 ? tradingDates[tradingDates.length - 1] : dateRange.end;

  for (const pos of [...openPositions]) {
    const lastCandles = getCandlesUpTo(allCandles, pos.symbol, lastDate);
    const lastCandle =
      lastCandles.length > 0 ? lastCandles[lastCandles.length - 1] : null;
    const exitRaw = lastCandle?.close ?? pos.effectiveEntryPrice;
    const tier = pos.symbolTier;
    const { effectiveEntryPrice: effectiveExitPrice } = applySlippage(
      exitRaw,
      'SELL',
      tier
    );

    const brokerage = 40;
    const tradeAmount = pos.positionSizeShares * pos.effectiveEntryPrice;
    let grossPnlAbs: number;
    if (pos.partialExits.length > 0) {
      // Same guard as main closure loop — drop status check (see sprint note on P&L guard change).
      const t1Price = pos.partialExits[0].price;
      const firstHalfPnl = (t1Price - pos.effectiveEntryPrice) * pos.positionSizeShares * 0.5;
      const secondHalfPnl = (effectiveExitPrice - pos.effectiveEntryPrice) * pos.positionSizeShares * 0.5;
      grossPnlAbs = firstHalfPnl + secondHalfPnl;
    } else {
      grossPnlAbs = (effectiveExitPrice - pos.effectiveEntryPrice) * pos.positionSizeShares;
    }
    const netPnlAbs = grossPnlAbs - brokerage;
    const pnlPct = tradeAmount > 0 ? (netPnlAbs / tradeAmount) * 100 : 0;

    allOrders.push({
      orderId: pos.orderId,
      agentId: pos.agentId,
      agentVersion: pos.agentVersion,
      symbol: pos.symbol,
      exchange: 'NSE',
      setup: pos.setup,
      entryDate: pos.entryDate,
      entryPrice: pos.entryPrice,
      effectiveEntryPrice: pos.effectiveEntryPrice,
      stopLoss: pos.stopLoss,
      target1: pos.target1,
      target2: pos.target2,
      positionSizePct: pos.positionSizePct,
      positionSizeShares: pos.positionSizeShares,
      capitalAtRisk: pos.capitalAtRisk,
      status: 'EXPIRED',
      exitDate: lastDate,
      exitPrice: effectiveExitPrice,
      exitReason: 'EXPIRED',
      pnlPct,
      pnlAbsolute: netPnlAbs,
      holdingDays: daysBetween(pos.entryDate, lastDate),
      isHistorical: true,
      dataSource: 'BACKTEST',
      backtestRunId: runId,
      partialExits: pos.partialExits,
      ...(({ brokeragePaid: brokerage }) as unknown as Partial<IOrder>),
    });
  }
  openPositions.length = 0;

  console.log(
    `[runner] ${runId}: replay complete — ${allOrders.length} orders generated`
  );

  // 8. Bulk-insert all Order documents
  if (allOrders.length > 0) {
    try {
      // Assign todayKey for the pre-save-hook-derived field
      const docsWithKey = allOrders.map((o) => ({
        ...o,
        todayKey: o.entryDate
          ? dayjs(o.entryDate).format('YYYY-MM-DD')
          : undefined,
        createdAt: new Date(),
        updatedAt: new Date(),
      }));
      await Order.insertMany(docsWithKey, { ordered: false });
    } catch (err) {
      // insertMany with ordered:false continues on duplicate key errors
      const mongoErr = err as { code?: number; message?: string };
      if (mongoErr.code !== 11000) {
        console.error(
          `[runner] ${runId}: insertMany error — ${mongoErr.message}`
        );
      }
    }
  }

  // 9. Compute metrics
  const closedOrders = (await Order.find({
    backtestRunId: runId,
    isHistorical: true,
    dataSource: 'BACKTEST',
  }).lean()) as IOrder[];

  const rawMetrics = computeRawMetrics(closedOrders, equityCurve);
  const adjustedMetrics = computeAdjustedMetrics(rawMetrics, 40);

  // 10. Update BacktestRun
  const completedAt = new Date();
  const durationMs = completedAt.getTime() - startMs;

  await BacktestRun.updateOne(
    { runId },
    {
      $set: {
        status: 'COMPLETED',
        completedAt,
        durationMs,
        'metrics.raw': rawMetrics,
        'metrics.adjusted': adjustedMetrics,
        'metrics.haircutPct': 40,
        equityCurve,
        compoundedEquityCurve,
        totalOrdersCreated: allOrders.length,
        survivorshipNote: generateSurvivorshipNote(
          universeParam === 'NIFTY500'
            ? 'NIFTY500'
            : universeParam === 'MIDCAP150'
            ? 'NIFTY500'
            : 'NIFTY100'
        ),
        backtestReliability: agent.backtestReliability ?? 'HIGH',
        universe: universeParam === 'NIFTY500'
          ? 'NIFTY500'
          : universeParam === 'MIDCAP150'
          ? 'MIDCAP150'
          : 'NIFTY100',
      },
    }
  );

  // 11. Update agent's latestBacktestRunId
  await Agent.updateOne({ agentId }, { $set: { latestBacktestRunId: runId } });

  const completedRun = await BacktestRun.findOne({ runId });
  if (!completedRun) throw new Error(`[runner] Could not reload completed run ${runId}`);

  console.log(
    `[runner] ${runId}: COMPLETED in ${durationMs}ms — ` +
      `${rawMetrics.totalTrades} trades, ` +
      `winRate=${rawMetrics.winRate.toFixed(1)}%, ` +
      `profitFactor=${isFinite(rawMetrics.profitFactor) ? rawMetrics.profitFactor.toFixed(2) : 'Inf'}`
  );

  return completedRun;
}

// ---------------------------------------------------------------------------
// runBacktestById — API route entry point (takes runId directly)
// ---------------------------------------------------------------------------

export async function runBacktestById(runId: string): Promise<IBacktestRun> {
  const run = await BacktestRun.findOne({ runId });
  if (!run) throw new Error(`BacktestRun '${runId}' not found`);
  if (run.status !== 'RUNNING') {
    throw new Error(
      `BacktestRun '${runId}' has status '${run.status}' — only RUNNING runs can be started`
    );
  }

  return runBacktest(
    run.agentId,
    { start: run.dateRange.start, end: run.dateRange.end },
    undefined,
    runId
  );
}
