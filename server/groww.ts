/**
 * Groww API proxy handlers — quote, history, search
 *
 * Symbols are accepted in Yahoo Finance format (RELIANCE.NS / RELIANCE.BO)
 * and converted to Groww format (trading_symbol + exchange) at the boundary.
 * Search results are returned in Yahoo format so the rest of the app
 * (fundamentals, news, screener) continues to work unchanged.
 */

import 'dotenv/config'
import https from 'https'
import http from 'http'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { IncomingMessage } from 'http'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const LOG_FILE  = path.join(__dirname, 'groww.log')

function log(level: 'INFO' | 'WARN' | 'ERROR', msg: string, extra?: unknown): void {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}${extra !== undefined ? ' ' + JSON.stringify(extra) : ''}\n`
  process.stdout.write(line)
  fs.appendFileSync(LOG_FILE, line)
}

// Clear log on startup so it's easy to read
fs.writeFileSync(LOG_FILE, `=== groww.log started at ${new Date().toISOString()} ===\n`)

const GROWW_API_KEY    = process.env.GROWW_API_KEY ?? ''
const GROWW_API_SECRET = process.env.GROWW_API_SECRET ?? ''
const INSTRUMENTS_URL  = 'https://growwapi-assets.groww.in/instruments/instrument.csv'

log('INFO', 'groww.ts loaded', {
  hasApiKey: !!GROWW_API_KEY,
  apiKeyPrefix: GROWW_API_KEY.slice(0, 8) + '...',
  hasApiSecret: !!GROWW_API_SECRET,
})

// ── Session token (exchanged from API key + secret) ───────────────────────────

interface SessionState {
  token: string
  fetchedAt: number
}

let _session: SessionState | null = null
const SESSION_TTL = 23 * 60 * 60 * 1000 // refresh every 23h (expires daily at 6 AM IST)
const SESSION_CACHE_FILE = path.join(__dirname, '.groww-session.json')

// Persist token to disk so it survives process restarts.
// Without this, every `npx tsx` invocation triggers a fresh token exchange,
// quickly exhausting Groww's daily token request limit.
function loadSessionFromDisk(): SessionState | null {
  try {
    if (!fs.existsSync(SESSION_CACHE_FILE)) return null
    const raw = fs.readFileSync(SESSION_CACHE_FILE, 'utf-8')
    const parsed = JSON.parse(raw) as SessionState
    if (!parsed.token || !parsed.fetchedAt) return null
    return parsed
  } catch {
    return null
  }
}

function saveSessionToDisk(session: SessionState): void {
  try {
    fs.writeFileSync(SESSION_CACHE_FILE, JSON.stringify(session), 'utf-8')
  } catch {
    // non-fatal — fall back to in-memory only
  }
}

async function httpsPost(
  hostname: string, path: string,
  headers: Record<string, string>,
  body: string
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      { hostname, path, method: 'POST', headers: { ...headers, 'Content-Length': Buffer.byteLength(body) } },
      (res: IncomingMessage) => {
        let data = ''
        res.on('data', (c: Buffer) => (data += c.toString()))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }))
      }
    )
    req.on('error', reject)
    req.setTimeout(10_000, () => { req.destroy(); reject(new Error('Token exchange timeout')) })
    req.write(body)
    req.end()
  })
}

async function fetchSessionToken(): Promise<string> {
  if (!GROWW_API_KEY || !GROWW_API_SECRET) {
    log('ERROR', 'Missing credentials', { hasApiKey: !!GROWW_API_KEY, hasApiSecret: !!GROWW_API_SECRET })
    throw new Error('GROWW_API_KEY and GROWW_API_SECRET must both be set in .env')
  }

  const timestamp = String(Math.floor(Date.now() / 1000))
  const checksum = crypto
    .createHash('sha256')
    .update(GROWW_API_SECRET + timestamp)
    .digest('hex')

  const bodyStr = JSON.stringify({ key_type: 'approval', checksum, timestamp })

  log('INFO', 'Requesting session token from Groww', { endpoint: '/v1/token/api/access', keyPrefix: GROWW_API_KEY.slice(0, 8) })

  const res = await httpsPost(
    'api.groww.in',
    '/v1/token/api/access',
    {
      'Authorization': `Bearer ${GROWW_API_KEY}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'X-API-VERSION': '1.0',
    },
    bodyStr
  )

  log('INFO', 'Token exchange response', { status: res.status, body: res.body.slice(0, 300) })

  let data: Record<string, unknown>
  try {
    data = JSON.parse(res.body) as Record<string, unknown>
  } catch {
    log('ERROR', 'Token exchange response not valid JSON', { body: res.body.slice(0, 300) })
    throw new Error(`Groww token exchange returned non-JSON (${res.status}): ${res.body.slice(0, 200)}`)
  }

  if (res.status !== 200 || data['status'] === 'FAILURE') {
    const err = data['error'] as Record<string, string> | undefined
    log('ERROR', 'Token exchange failed', { status: res.status, growwStatus: data['status'], error: err, body: res.body.slice(0, 300) })
    throw new Error(`Groww token exchange failed (${res.status}): ${err?.['message'] ?? res.body.slice(0, 200)}`)
  }

  const payload = data['payload'] as Record<string, unknown>
  const token = (payload?.['token'] ?? data['token']) as string | undefined
  if (!token) {
    log('ERROR', 'Token exchange returned no token field', { keys: Object.keys(payload ?? data) })
    throw new Error(`Groww token exchange returned no token: ${res.body.slice(0, 200)}`)
  }

  log('INFO', 'Session token acquired successfully', { tokenPrefix: token.slice(0, 12) + '...' })
  return token
}

async function getSessionToken(): Promise<string> {
  // 1. Check in-memory cache
  if (_session && Date.now() - _session.fetchedAt < SESSION_TTL) return _session.token
  // 2. Check disk cache (survives process restarts)
  const disk = loadSessionFromDisk()
  if (disk && Date.now() - disk.fetchedAt < SESSION_TTL) {
    _session = disk
    log('INFO', 'Session token loaded from disk cache', { tokenPrefix: disk.token.slice(0, 12) + '...' })
    return _session.token
  }
  // 3. Fetch fresh token from Groww
  const token = await fetchSessionToken()
  _session = { token, fetchedAt: Date.now() }
  saveSessionToDisk(_session)
  return token
}

// ── Symbol conversion ─────────────────────────────────────────────────────────

function parseSymbol(yahooSymbol: string): { symbol: string; exchange: 'NSE' | 'BSE' } {
  if (yahooSymbol.endsWith('.NS')) return { symbol: yahooSymbol.slice(0, -3), exchange: 'NSE' }
  if (yahooSymbol.endsWith('.BO')) return { symbol: yahooSymbol.slice(0, -3), exchange: 'BSE' }
  return { symbol: yahooSymbol, exchange: 'NSE' }
}

// ── Groww API fetch ───────────────────────────────────────────────────────────

async function growwFetchOnce(path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const sessionToken = await getSessionToken()
  const url = new URL(path, 'https://api.groww.in')
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v))

  log('INFO', `Groww API call: ${path}`, { params, tokenPrefix: sessionToken.slice(0, 12) + '...' })

  let httpStatus = 0
  const body = await new Promise<string>((resolve, reject) => {
    const req = https.get(
      { hostname: url.hostname, path: url.pathname + url.search,
        headers: { Authorization: `Bearer ${sessionToken}`, Accept: 'application/json', 'X-API-VERSION': '1.0' } },
      (res: IncomingMessage) => {
        httpStatus = res.statusCode ?? 0
        let b = ''
        res.on('data', (chunk: Buffer) => (b += chunk.toString()))
        res.on('end', () => resolve(b))
      }
    )
    req.on('error', (err) => { log('ERROR', `Groww HTTPS error on ${path}`, { message: err.message }); reject(err) })
    req.setTimeout(10_000, () => { req.destroy(); reject(new Error('Groww request timeout')) })
  })

  log('INFO', `Groww API response: ${path}`, { httpStatus, bodyPreview: body.slice(0, 200) })

  let data: Record<string, unknown>
  try {
    data = JSON.parse(body) as Record<string, unknown>
  } catch {
    log('ERROR', 'Groww response not JSON', { httpStatus, body: body.slice(0, 300) })
    throw new Error(`Failed to parse Groww response: ${body.slice(0, 120)}`)
  }

  if (data['status'] === 'FAILURE') {
    const errObj = data['error'] as Record<string, string> | undefined
    if (errObj?.['code'] === 'UNAUTHORIZED') {
      log('WARN', 'UNAUTHORIZED from Groww — clearing session token', errObj)
      _session = null  // force token refresh on next call
    } else {
      log('ERROR', 'Groww API returned FAILURE', { error: errObj, fullBody: body.slice(0, 300) })
    }
    throw new Error(errObj?.['message'] ?? 'Groww API error')
  }

  return (data['payload'] as Record<string, unknown>) ?? data
}

// Retry once on UNAUTHORIZED — Groww tokens expire at 6 AM IST daily.
// First request after expiry clears the stale session; retry gets a fresh token.
export async function growwFetch(path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  try {
    return await growwFetchOnce(path, params)
  } catch (err) {
    if (_session === null) {
      // Session was cleared by UNAUTHORIZED — retry with fresh token
      console.warn('[groww] token expired — retrying with fresh token')
      return growwFetchOnce(path, params)
    }
    throw err
  }
}

// ── Instruments CSV cache ─────────────────────────────────────────────────────

interface Instrument {
  exchange: string
  trading_symbol: string
  name: string
  segment: string
  series: string
}

let instrumentsCache: Instrument[] | null = null
let instrumentsFetchedAt = 0
const INSTRUMENTS_TTL = 24 * 60 * 60 * 1000

async function getInstruments(): Promise<Instrument[]> {
  if (instrumentsCache && Date.now() - instrumentsFetchedAt < INSTRUMENTS_TTL) {
    return instrumentsCache
  }

  const text = await new Promise<string>((resolve, reject) => {
    https.get(INSTRUMENTS_URL, (res: IncomingMessage) => {
      let body = ''
      res.on('data', (chunk: Buffer) => (body += chunk.toString()))
      res.on('end', () => resolve(body))
    }).on('error', reject)
  })

  const lines = text.trim().split('\n')
  const headers = lines[0].split(',')
  const idx = (col: string) => headers.indexOf(col)
  const iEx = idx('exchange'), iSym = idx('trading_symbol'), iName = idx('name')
  const iSeg = idx('segment'), iSer = idx('series')

  instrumentsCache = lines.slice(1).map(line => {
    const c = line.split(',')
    return { exchange: c[iEx] ?? '', trading_symbol: c[iSym] ?? '', name: c[iName] ?? '', segment: c[iSeg] ?? '', series: c[iSer] ?? '' }
  })
  instrumentsFetchedAt = Date.now()
  console.log(`[groww] instruments loaded: ${instrumentsCache.length} rows`)
  return instrumentsCache
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getMarketState(): 'PRE' | 'REGULAR' | 'CLOSED' {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000)
  const day = ist.getUTCDay()
  if (day === 0 || day === 6) return 'CLOSED'
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes()
  if (mins >= 555 && mins <= 930) return 'REGULAR' // 09:15–15:30 IST
  if (mins >= 540 && mins < 555) return 'PRE'       // 09:00–09:15 IST
  return 'CLOSED'
}

function toGrowwDate(d: Date): string {
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000)
  return ist.toISOString().replace('T', ' ').substring(0, 19)
}

function rangeToGrowwParams(range: string): { days: number; interval: number } {
  switch (range) {
    case '1d':  return { days: 1,    interval: 5 }
    case '5d':  return { days: 5,    interval: 60 }
    case '1mo': return { days: 30,   interval: 1440 }
    case '3mo': return { days: 90,   interval: 1440 }
    case '6mo': return { days: 180,  interval: 1440 }
    case '1y':  return { days: 365,  interval: 1440 }
    case '2y':  return { days: 730,  interval: 1440 }
    case '5y':  return { days: 1080, interval: 10080 }
    case '10y': return { days: 1080, interval: 10080 }
    case 'max': return { days: 1080, interval: 10080 }
    case 'ytd': {
      const now = new Date()
      const days = Math.ceil((now.getTime() - new Date(now.getFullYear(), 0, 1).getTime()) / 86400000)
      return { days, interval: 1440 }
    }
    default: return { days: 365, interval: 1440 }
  }
}

function jsonResponse(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
  res.end(JSON.stringify(data))
}

// ── Route handlers ────────────────────────────────────────────────────────────

export async function handleGrowwQuote(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (!GROWW_API_KEY || !GROWW_API_SECRET) { jsonResponse(res, 503, { error: 'GROWW_API_KEY and GROWW_API_SECRET must be set in .env' }); return }

  const qs = new URL(req.url ?? '/', 'http://x').searchParams
  const rawSymbol = qs.get('symbol') ?? ''
  if (!rawSymbol) { jsonResponse(res, 400, { error: 'symbol param required' }); return }

  const { symbol, exchange } = parseSymbol(rawSymbol)

  try {
    const p = await growwFetch('/v1/live-data/quote', { trading_symbol: symbol, exchange, segment: 'CASH' })
    const ohlc = (p['ohlc'] as Record<string, number>) ?? {}
    const price = (p['last_price'] as number) ?? 0

    jsonResponse(res, 200, {
      symbol: rawSymbol,
      shortName: symbol,
      longName: null,
      currency: 'INR',
      exchange,
      quoteType: 'EQUITY',
      regularMarketPrice: price,
      regularMarketChange: (p['day_change'] as number) ?? 0,
      regularMarketChangePercent: (p['day_change_perc'] as number) ?? 0,
      regularMarketOpen: ohlc['open'] ?? price,
      regularMarketDayHigh: ohlc['high'] ?? price,
      regularMarketDayLow: ohlc['low'] ?? price,
      regularMarketPreviousClose: ohlc['close'] ?? price,
      regularMarketVolume: (p['volume'] as number) ?? 0,
      regularMarketTime: Math.floor(Date.now() / 1000),
      preMarketPrice: null, preMarketChange: null, preMarketChangePercent: null,
      postMarketPrice: null, postMarketChange: null, postMarketChangePercent: null,
      marketCap: (p['market_cap'] as number) ?? null,
      trailingPE: null, forwardPE: null, priceToBook: null, trailingEps: null, forwardEps: null,
      fiftyTwoWeekHigh: (p['week_52_high'] as number) ?? price,
      fiftyTwoWeekLow: (p['week_52_low'] as number) ?? price,
      fiftyTwoWeekChangePercent: null, fiftyDayAverage: null, twoHundredDayAverage: null,
      averageDailyVolume3Month: null, averageDailyVolume10Day: null,
      dividendRate: null, dividendYield: null, exDividendDate: null,
      marketState: getMarketState(),
    })
  } catch (err) {
    log('ERROR', `quote 502 for ${rawSymbol}`, { message: (err as Error).message, stack: (err as Error).stack?.split('\n')[1] })
    jsonResponse(res, 502, { error: (err as Error).message })
  }
}

export async function handleGrowwHistory(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (!GROWW_API_KEY || !GROWW_API_SECRET) { jsonResponse(res, 503, { error: 'GROWW_API_KEY and GROWW_API_SECRET must be set in .env' }); return }

  const qs = new URL(req.url ?? '/', 'http://x').searchParams
  const rawSymbol = qs.get('symbol') ?? ''
  const range = qs.get('range') ?? '1y'
  if (!rawSymbol) { jsonResponse(res, 400, { error: 'symbol param required' }); return }

  const { symbol, exchange } = parseSymbol(rawSymbol)
  const { days, interval } = rangeToGrowwParams(range)
  const now = new Date()
  const start = new Date(now.getTime() - days * 86400_000)

  try {
    const p = await growwFetch('/v1/historical/candle/range', {
      trading_symbol: symbol, exchange, segment: 'CASH',
      start_time: toGrowwDate(start), end_time: toGrowwDate(now),
      interval_in_minutes: String(interval),
    })

    const candles = ((p['candles'] as [number, number, number, number, number, number][]) ?? [])
      .map(([ts, open, high, low, close, volume]) => ({
        date: new Date(ts * 1000).toISOString().substring(0, 10),
        timestamp: ts, open, high, low, close, adjClose: null, volume,
      }))

    jsonResponse(res, 200, candles)
  } catch (err) {
    log('ERROR', `history 502 for ${rawSymbol}`, { message: (err as Error).message })
    jsonResponse(res, 502, { error: (err as Error).message })
  }
}

export async function handleGrowwSearch(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const qs = new URL(req.url ?? '/', 'http://x').searchParams
  const q = (qs.get('q') ?? '').trim().toLowerCase()
  const limit = Math.min(parseInt(qs.get('limit') ?? '8', 10), 20)

  if (!q) { jsonResponse(res, 200, []); return }

  try {
    const instruments = await getInstruments()

    const results = instruments
      .filter(i => i.segment === 'CASH' && i.series === 'EQ')
      .filter(i => i.trading_symbol.toLowerCase().includes(q) || i.name.toLowerCase().includes(q))
      .slice(0, limit)
      .map(i => ({
        // Return Yahoo-style symbol so fundamentals/news/screener work unchanged
        symbol: i.exchange === 'NSE' ? `${i.trading_symbol}.NS` : `${i.trading_symbol}.BO`,
        shortname: i.name,
        longname: i.name,
        exchDisp: i.exchange,
        typeDisp: 'Equity',
        score: null,
      }))

    jsonResponse(res, 200, results)
  } catch (err) {
    console.error('[groww] search error:', err)
    jsonResponse(res, 502, { error: (err as Error).message })
  }
}

// ── Nifty 50 movers ───────────────────────────────────────────────────────────

// Current Nifty 50 constituents (NSE trading symbols)
export const NIFTY50_SYMBOLS = [
  'ADANIENT', 'ADANIPORTS', 'APOLLOHOSP', 'ASIANPAINT', 'AXISBANK',
  'BAJAJ-AUTO', 'BAJFINANCE', 'BAJAJFINSV', 'BEL', 'BHARTIARTL',
  'BPCL', 'BRITANNIA', 'CIPLA', 'COALINDIA', 'DRREDDY',
  'EICHERMOT', 'GRASIM', 'HCLTECH', 'HDFCBANK', 'HDFCLIFE',
  'HEROMOTOCO', 'HINDALCO', 'HINDUNILVR', 'ICICIBANK', 'INDUSINDBK',
  'INFOSYS', 'ITC', 'JSWSTEEL', 'KOTAKBANK', 'LT',
  'M&M', 'MARUTI', 'NESTLEIND', 'NTPC', 'ONGC',
  'POWERGRID', 'RELIANCE', 'SBILIFE', 'SBIN', 'SHRIRAMFIN',
  'SUNPHARMA', 'TATACONSUM', 'TATAMOTORS', 'TATASTEEL', 'TCS',
  'TECHM', 'TITAN', 'TRENT', 'ULTRACEMCO', 'WIPRO',
]

// NIFTY 100 constituents — Nifty 50 + 50 additional Nifty Next 50 stocks
// Used as the backtest universe (AC2 of backtest-runner sprint).
export const NIFTY100_SYMBOLS: string[] = [
  // ── Nifty 50 (all 50) ───────────────────────────────────────────────────────
  'ADANIENT', 'ADANIPORTS', 'APOLLOHOSP', 'ASIANPAINT', 'AXISBANK',
  'BAJAJ-AUTO', 'BAJFINANCE', 'BAJAJFINSV', 'BEL', 'BHARTIARTL',
  'BPCL', 'BRITANNIA', 'CIPLA', 'COALINDIA', 'DRREDDY',
  'EICHERMOT', 'GRASIM', 'HCLTECH', 'HDFCBANK', 'HDFCLIFE',
  'HEROMOTOCO', 'HINDALCO', 'HINDUNILVR', 'ICICIBANK', 'INDUSINDBK',
  'INFOSYS', 'ITC', 'JSWSTEEL', 'KOTAKBANK', 'LT',
  'M&M', 'MARUTI', 'NESTLEIND', 'NTPC', 'ONGC',
  'POWERGRID', 'RELIANCE', 'SBILIFE', 'SBIN', 'SHRIRAMFIN',
  'SUNPHARMA', 'TATACONSUM', 'TATAMOTORS', 'TATASTEEL', 'TCS',
  'TECHM', 'TITAN', 'TRENT', 'ULTRACEMCO', 'WIPRO',
  // ── Nifty Next 50 (50 additional) ──────────────────────────────────────────
  'ABB', 'ADANIGREEN', 'ADANIPOWER', 'AMBUJACEM', 'AUROPHARMA',
  'BAJAJHFL', 'BANKBARODA', 'BERGEPAINT', 'BOSCHLTD', 'CANBK',
  'CHOLAFIN', 'COLPAL', 'DABUR', 'DMART', 'DIVISLAB',
  'DLF', 'GODREJCP', 'GODREJPROP', 'HAVELLS', 'ICICIPRULI',
  'INDHOTEL', 'INDUSTOWER', 'IRCTC', 'JINDALSTEL', 'LICI',
  'LODHA', 'LUPIN', 'MARICO', 'MAXHEALTH', 'MCDOWELL-N',
  'MUTHOOTFIN', 'NAUKRI', 'NHPC', 'OBEROIRLTY', 'OFSS',
  'PAYTM', 'PERSISTENT', 'PIDILITIND', 'PIIND', 'PNB',
  'POLICYBZR', 'RECLTD', 'SAIL', 'SIEMENS', 'SRF',
  'TORNTPHARM', 'TVSMOTOR', 'UNIONBANK', 'VBL', 'ZOMATO',
]

// NIFTY 500 — extra symbols that are in Nifty 500 but NOT in NIFTY100_SYMBOLS.
// These are genuine NSE-listed midcap/smallcap Nifty 500 constituents.
// Symbols that already appear in NIFTY100_SYMBOLS above are excluded.
// Sprint contract provided list cross-referenced; NIFTY100 duplicates removed.
export const NIFTY500_EXTRA_SYMBOLS: string[] = [
  // Chemicals / Specialty
  'AARTIIND', 'ALKYLAMINE', 'ATUL', 'DEEPAKNTR', 'FINEORG', 'FLUOROCHEM',
  'GALAXYSURF', 'GNFC', 'GSFC', 'HIKAL', 'NAVINFLUOR', 'NOCIL', 'SUMICHEM',
  'VINATIORGA',
  // Pharma / Healthcare
  'AJANTPHARM', 'ALKEM', 'IPCALAB', 'LAURUSLABS', 'LALPATHLAB', 'METROPOLIS',
  'NATCOPHARM', 'THYROCARE', 'WOCKPHARMA', 'ZYDUSLIFE', 'ZYDUSWELL', 'SOLARA',
  'SUVEN', 'SYNGENE', 'SEQUENT', 'POLYMED', 'PFIZER', 'GLAXO', 'HCG',
  // Auto Ancillaries
  'AMARAJABAT', 'APOLLOTYRE', 'BALKRISIND', 'CEATLTD', 'EXIDEIND', 'JKTYRE',
  'MRF', 'SCHAEFFLER', 'SKFINDIA', 'SUNDRMFAST', 'TIMKEN', 'GRINDWELL',
  // FMCG / Consumer
  'BATAINDIA', 'EMAMILTD', 'GILLETTE', 'GODREJAGRO', 'GODREJIND', 'RELAXO',
  'RADICO', 'UNITDSPR', 'VSTIND', 'WHIRLPOOL', 'ZEEL',
  // IT / Tech
  'BSOFT', 'CYIENT', 'HAPPSTMNDS', 'HEXAWARE', 'KPITTECH', 'LATENTVIEW',
  'MASTEK', 'MINDTREE', 'NIITTECH', 'TANLA', 'TATAELXSI', 'TATATECH', 'LTTS',
  // Banks / NBFC
  'AAVAS', 'AUBANK', 'CANFINHOME', 'CENTRALBK', 'CSBBANK', 'EQUITASBNK',
  'FEDERALBNK', 'IDFCFIRSTB', 'IIFL', 'JMFINANCIAL', 'RBLBANK', 'SRTRANSFIN',
  'SURYODAY', 'UJJIVANSFB', 'POONAWALLA', 'ISEC', 'ANGELONE',
  'KFINTECH', 'MOTILALOFS', 'UTIAMC', 'HDFCAMC', 'CAMS',
  // Insurance
  'GICRE', 'NIACL', 'STARHEALTH', 'MFSL',
  // Capital Goods / Infra / Defence
  'AIAENG', 'CUMMINSIND', 'ELGIEQUIP', 'ENGINERSIN', 'KALPATPOWR',
  'POWERMECH', 'THERMAX', 'TITAGARH', 'MIDHANI', 'COCHINSHIP',
  'GPPL', 'NBCC', 'NCC', 'RITES', 'RAILTEL',
  // Power / Utilities
  'IREDA', 'SJVN', 'RPOWER', 'RVNL', 'OLECTRA', 'TRITURBINE',
  // Metals / Mining
  'GRAPHITE', 'HINDCOPPER', 'MOIL', 'NSLNISP', 'SHYAMMETL', 'TATAMETALI',
  'WELCORP', 'JSL',
  // Oil & Gas
  'HINDPETRO', 'OIL', 'SUPPETRO', 'GUJPETRO', 'COALMINES',
  // Cement
  'DALBHARAT', 'JKCEMENT', 'JKLAKSHMI', 'JKPAPER', 'RAMCOCEM',
  // Consumer / Retail
  'APLAPOLLO', 'ASTRAL', 'DIXON', 'KAJARIACER', 'PAGEIND', 'PVRINOX',
  'SAFARI', 'SAPPHIRE', 'TCNSBRANDS',
  // Realty
  'PHOENIXLTD', 'SOBHA', 'HUDCO', 'PRESTIGE',
  // Telecom / Media
  'HFCL', 'STLTECH', 'TAKE',
  // Logistics / Transport / HR
  'CONCOR', 'TEAMLEASE', 'QUESS',
  // Exchange / Broking
  'BSE', 'IEX', 'MCX',
  // Diversified / Conglomerate
  'TATAINVEST',
  // Textiles / Apparel
  'ABFRL', 'ARVINDFASN', 'GARFIBRES', 'RAJESHEXPO', 'TRIDENT',
  'WELSPUNLIV', 'VIPIND',
  // Agro / Fertilisers
  'BAYERCROP', 'DHANUKA', 'EIDPARRY', 'RALLIS', 'RENUKA',
  // Miscellaneous
  'APTUS', 'ASAHIINDIA', 'BALRAMCHIN', 'CASTROLIND',
  'CROMPTON', 'DCMSHRIRAM', 'DELTACORP', 'ESCORTS', 'FINPIPE', 'FORTIS',
  'GLENMARK', 'GRANULES', 'GUJGASLTD', 'HONAUT', 'IRFC',
  'JUBLFOOD', 'JUBLINGREA', 'KALYANKJIL', 'KAYNES', 'KIMS', 'KRBL',
  'LINDEINDIA', 'LUXIND', 'MAHSCOOTER', 'NYKAA',
  'ORIENTELEC', 'PDSL', 'PETRONET', 'POLYCAB',
  'SONACOMS', 'TATAPOWER', 'TORNTPOWER',
  'UPL', 'VOLTAS', 'LICHSGFIN',
]

// NIFTY 500 combined universe — used by agents that opt in via params['universe'] = 'NIFTY500'
export const NIFTY500_SYMBOLS: string[] = [...NIFTY100_SYMBOLS, ...NIFTY500_EXTRA_SYMBOLS]

// NIFTY Midcap 150 — genuine Nifty Midcap 150 constituents (₹5k–20kCr market cap).
// Used by agent_03_trend_rider (MIDCAP150 universe).
// Symbols that already appear in NIFTY100_SYMBOLS are included here only if they are
// genuine Midcap 150 members — runner uses this list independently.
export const NIFTY_MIDCAP_150_SYMBOLS: string[] = [
  'ABFRL', 'AIAENG', 'AJANTPHARM', 'ALKEM', 'ANGELONE', 'APLAPOLLO', 'APLLTD', 'ASTRAL',
  'ATUL', 'AUBANK', 'AUROPHARMA', 'BALKRISIND', 'BALRAMCHIN', 'BATAINDIA', 'BERGEPAINT',
  'BHARATFORG', 'BSOFT', 'CAMS', 'CANFINHOME', 'CEATLTD', 'CHOLAFIN', 'COFORGE', 'CONCOR',
  'CROMPTON', 'CUMMINSIND', 'CYIENT', 'DALBHARAT', 'DEEPAKNTR', 'DIXON', 'ELGIEQUIP',
  'EMAMILTD', 'ESCORTS', 'EXIDEIND', 'FINEORG', 'FLUOROCHEM', 'FORTIS', 'GLENMARK', 'GNFC',
  'GODREJPROP', 'GRANULES', 'GRINDWELL', 'GSFC', 'GUJGASLTD', 'HAPPSTMNDS', 'HAVELLS',
  'HDFCAMC', 'HDFCLIFE', 'HINDPETRO', 'ICICIGI', 'ICICIPRULI', 'IEX', 'IPCALAB', 'IRCTC',
  'IREDA', 'IRFC', 'ISEC', 'JINDALSTEL', 'JKCEMENT', 'JUBLFOOD', 'KAJARIACER', 'KALPATPOWR',
  'KALYANKJIL', 'KAYNES', 'KFINTECH', 'KIMS', 'KPITTECH', 'LALPATHLAB', 'LATENTVIEW',
  'LAURUSLABS', 'LICHSGFIN', 'LTTS', 'MARICO', 'MASTEK', 'MCX', 'METROPOLIS', 'MFSL',
  'MPHASIS', 'MUTHOOTFIN', 'NATCOPHARM', 'NAUKRI', 'NAVINFLUOR', 'NBCC', 'NCC', 'NMDC',
  'NYKAA', 'OFSS', 'OIL', 'PAGEIND', 'PERSISTENT', 'PHOENIXLTD', 'PIDILITIND', 'PIIND',
  'POLICYBZR', 'POLYCAB', 'POONAWALLA', 'PVRINOX', 'RADICO', 'RAILTEL', 'RAMCOCEM', 'RECLTD',
  'RELAXO', 'RITES', 'RVNL', 'SAFARI', 'SCHAEFFLER', 'SIEMENS', 'SJVN', 'SOBHA', 'SONACOMS',
  'SRTRANSFIN', 'STARHEALTH', 'SUMICHEM', 'SUNDARMFIN', 'SUNDRMFAST', 'SYNGENE', 'TANLA',
  'TATAELXSI', 'TATAPOWER', 'TATATECH', 'THERMAX', 'TIMKEN', 'TITAGARH', 'TORNTPHARM',
  'TORNTPOWER', 'TRENT', 'TRIDENT', 'UJJIVANSFB', 'UTIAMC', 'VBL', 'VINATIORGA', 'VOLTAS',
  'WELCORP', 'WIPRO', 'ZYDUSLIFE', 'ZYDUSWELL',
]

// Convenience alias — fetchCandles uses this directly
export const NIFTY_MIDCAP_150_ALL_SYMBOLS: string[] = [...NIFTY_MIDCAP_150_SYMBOLS]

interface MoversCache { data: unknown; ts: number }
let _moversCache: MoversCache | null = null
const MOVERS_TTL = 5 * 60 * 1000  // 5 min

export async function handleGrowwMovers(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (!GROWW_API_KEY || !GROWW_API_SECRET) {
    jsonResponse(res, 503, { error: 'GROWW_API_KEY and GROWW_API_SECRET must be set in .env' })
    return
  }

  // Serve from cache during the TTL window
  if (_moversCache && Date.now() - _moversCache.ts < MOVERS_TTL) {
    jsonResponse(res, 200, _moversCache.data)
    return
  }

  try {
    const results = await Promise.allSettled(
      NIFTY50_SYMBOLS.map(async symbol => {
        const p = await growwFetch('/v1/live-data/quote', { trading_symbol: symbol, exchange: 'NSE', segment: 'CASH' })
        return {
          symbol,
          shortName: symbol,
          regularMarketPrice: (p['last_price'] as number) ?? 0,
          regularMarketChange: (p['day_change'] as number) ?? 0,
          regularMarketChangePercent: (p['day_change_perc'] as number) ?? 0,
          regularMarketVolume: (p['volume'] as number) ?? 0,
          marketCap: null,
        }
      })
    )

    const stocks = results
      .filter((r): r is PromiseFulfilledResult<{ symbol: string; shortName: string; regularMarketPrice: number; regularMarketChange: number; regularMarketChangePercent: number; regularMarketVolume: number; marketCap: null }> => r.status === 'fulfilled')
      .map(r => r.value)
      .filter(s => s.regularMarketPrice > 0)

    const byChange = [...stocks].sort((a, b) => b.regularMarketChangePercent - a.regularMarketChangePercent)
    const byVolume = [...stocks].sort((a, b) => b.regularMarketVolume - a.regularMarketVolume)

    const data = {
      gainers: byChange.slice(0, 10),
      losers: byChange.slice(-10).reverse(),
      active: byVolume.slice(0, 10),
    }

    _moversCache = { data, ts: Date.now() }
    jsonResponse(res, 200, data)
  } catch (err) {
    log('ERROR', 'movers fetch failed', { message: (err as Error).message })
    jsonResponse(res, 502, { error: (err as Error).message })
  }
}

// ── NSE sector ETFs ───────────────────────────────────────────────────────────

// Sector ETFs as proxies for Indian sector performance
export const SECTOR_ETFS: { sector: string; symbol: string }[] = [
  { sector: 'Nifty 50',    symbol: 'NIFTYBEES' },
  { sector: 'Banking',     symbol: 'BANKBEES' },
  { sector: 'IT',          symbol: 'ITETF' },
  { sector: 'Junior Nifty',symbol: 'JUNIORBEES' },
  { sector: 'Infrastructure', symbol: 'INFRABEES' },
  { sector: 'Pharma',      symbol: 'PHARMABEES' },
  { sector: 'PSU Bank',    symbol: 'PSUBNKBEES' },
  { sector: 'Gold',        symbol: 'GOLDBEES' },
]

interface SectorCache { data: unknown; ts: number }
let _sectorCache: SectorCache | null = null
const SECTOR_TTL = 10 * 60 * 1000  // 10 min

export async function handleGrowwSectors(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (!GROWW_API_KEY || !GROWW_API_SECRET) {
    jsonResponse(res, 503, { error: 'GROWW_API_KEY and GROWW_API_SECRET must be set in .env' })
    return
  }

  if (_sectorCache && Date.now() - _sectorCache.ts < SECTOR_TTL) {
    jsonResponse(res, 200, _sectorCache.data)
    return
  }

  try {
    const results = await Promise.allSettled(
      SECTOR_ETFS.map(async ({ sector, symbol }) => {
        const p = await growwFetch('/v1/live-data/quote', { trading_symbol: symbol, exchange: 'NSE', segment: 'CASH' })
        return {
          sector,
          symbol,
          dayReturn: ((p['day_change_perc'] as number) ?? 0) / 100,
          weekReturn: null,
          monthReturn: null,
          ytdReturn: null,
          price: (p['last_price'] as number) ?? 0,
        }
      })
    )

    const data = results
      .filter((r): r is PromiseFulfilledResult<{ sector: string; symbol: string; dayReturn: number; weekReturn: null; monthReturn: null; ytdReturn: null; price: number }> => r.status === 'fulfilled')
      .map(r => r.value)
      .filter(s => s.price > 0)

    _sectorCache = { data, ts: Date.now() }
    jsonResponse(res, 200, data)
  } catch (err) {
    log('ERROR', 'sectors fetch failed', { message: (err as Error).message })
    jsonResponse(res, 502, { error: (err as Error).message })
  }
}

// Pre-warm on startup
getInstruments().catch(err => console.warn('[groww] instruments pre-warm failed:', err.message))
if (GROWW_API_KEY && GROWW_API_SECRET) {
  getSessionToken().catch(err => console.warn('[groww] token pre-warm failed:', err.message))
}
