/**
 * Yahoo Finance crumb + cookie lifecycle manager.
 *
 * Yahoo's crumb endpoint has become increasingly strict. This module tries
 * multiple strategies in order until one succeeds:
 *
 *  1. Direct crumb fetch (no cookie) — works when Yahoo doesn't enforce consent
 *  2. Cookie dance via a stock quote page (more realistic browser flow)
 *  3. Cookie dance via finance.yahoo.com home (original approach, fallback)
 *
 * Both query1 and query2 hosts are tried for each strategy.
 */

import https from 'https'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { IncomingMessage } from 'http'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CRUMB_CACHE_FILE = path.join(__dirname, '.crumb-cache.json')

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

// Crumb is typically valid ~1 hour; refresh at 50 min to reduce hammering
const CRUMB_TTL_MS = 50 * 60 * 1000

const CRUMB_HOSTS = [
  'query2.finance.yahoo.com',
  'query1.finance.yahoo.com',
]

interface CrumbState {
  crumb:     string
  cookieJar: string
  fetchedAt: number
}

let _state: CrumbState | null = null
let _refreshPromise: Promise<CrumbState> | null = null

// ── Disk persistence ───────────────────────────────────────────────────────

function loadCachedState(): CrumbState | null {
  try {
    const raw = fs.readFileSync(CRUMB_CACHE_FILE, 'utf-8')
    const state = JSON.parse(raw) as CrumbState
    if (Date.now() - state.fetchedAt < CRUMB_TTL_MS) {
      console.log('[crumb] loaded from disk cache')
      return state
    }
  } catch {
    // File missing or corrupt — treat as cold start
  }
  return null
}

function saveCachedState(state: CrumbState): void {
  try {
    fs.writeFileSync(CRUMB_CACHE_FILE, JSON.stringify(state), 'utf-8')
  } catch {
    // Non-fatal
  }
}

_state = loadCachedState()

// ── Minimal HTTPS GET helper ───────────────────────────────────────────────

function httpsGet(url: string, headers: Record<string, string>): Promise<{ status: number; headers: Record<string, string | string[]>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers }, (res: IncomingMessage) => {
      let body = ''
      res.on('data', (chunk: Buffer) => (body += chunk.toString()))
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers as Record<string, string | string[]>,
          body,
        })
      )
    })
    req.on('error', reject)
    req.setTimeout(10_000, () => { req.destroy(); reject(new Error('Crumb fetch timeout')) })
  })
}

// ── Cookie jar helpers ─────────────────────────────────────────────────────

function parseCookies(setCookieHeaders: string | string[] | undefined): Map<string, string> {
  const jar = new Map<string, string>()
  const headers = Array.isArray(setCookieHeaders) ? setCookieHeaders : setCookieHeaders ? [setCookieHeaders] : []
  for (const h of headers) {
    const [pair] = h.split(';')
    const idx = pair.indexOf('=')
    if (idx === -1) continue
    jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim())
  }
  return jar
}

function mergeCookieJar(existing: string, newHeaders: string | string[] | undefined): string {
  const jar = new Map<string, string>()
  for (const pair of existing.split('; ')) {
    const idx = pair.indexOf('=')
    if (idx !== -1) jar.set(pair.slice(0, idx), pair.slice(idx + 1))
  }
  for (const [k, v] of parseCookies(newHeaders)) {
    jar.set(k, v)
  }
  return Array.from(jar.entries()).map(([k, v]) => `${k}=${v}`).join('; ')
}

// ── Strategy helpers ───────────────────────────────────────────────────────

const BASE_HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept-Encoding': 'identity',
  'Connection': 'keep-alive',
}

/** Try crumb fetch on a given host with provided cookies (may be empty). */
async function tryCrumb(host: string, cookieJar: string): Promise<{ crumb: string; cookieJar: string } | null> {
  const url = `https://${host}/v1/test/getcrumb`
  const headers: Record<string, string> = {
    ...BASE_HEADERS,
    'Accept': 'text/plain, */*',
    'Referer': 'https://finance.yahoo.com/',
  }
  if (cookieJar) headers['Cookie'] = cookieJar

  const res = await httpsGet(url, headers)
  const merged = mergeCookieJar(cookieJar, res.headers['set-cookie'])
  const crumb = res.body.trim()

  if (res.status === 200 && crumb && !crumb.startsWith('{') && !crumb.startsWith('<')) {
    return { crumb, cookieJar: merged }
  }
  return null
}

// ── Core refresh — tries multiple strategies ────────────────────────────────

async function doRefresh(): Promise<CrumbState> {
  // Strategy 1: direct crumb fetch without cookies (works surprisingly often)
  for (const host of CRUMB_HOSTS) {
    try {
      const result = await tryCrumb(host, '')
      if (result) {
        const state: CrumbState = { ...result, fetchedAt: Date.now() }
        saveCachedState(state)
        console.log(`[crumb] strategy 1 success (${host}): ${result.crumb}`)
        return state
      }
    } catch { /* try next */ }
  }

  // Strategy 2: cookie dance via a stock quote page (more browser-like)
  for (const seedUrl of [
    'https://finance.yahoo.com/quote/RELIANCE.NS/',
    'https://finance.yahoo.com/quote/AAPL/',
  ]) {
    try {
      const seedRes = await httpsGet(seedUrl, BASE_HEADERS)
      let cookieJar = mergeCookieJar('', seedRes.headers['set-cookie'])

      if (!cookieJar) continue

      for (const host of CRUMB_HOSTS) {
        const result = await tryCrumb(host, cookieJar)
        if (result) {
          const state: CrumbState = { ...result, fetchedAt: Date.now() }
          saveCachedState(state)
          console.log(`[crumb] strategy 2 success (${seedUrl} → ${host}): ${result.crumb}`)
          return state
        }
      }
    } catch { /* try next */ }
  }

  // Strategy 3: original home page cookie dance
  try {
    const homeRes = await httpsGet('https://finance.yahoo.com/', BASE_HEADERS)
    let cookieJar = mergeCookieJar('', homeRes.headers['set-cookie'])

    for (const host of CRUMB_HOSTS) {
      try {
        const result = await tryCrumb(host, cookieJar)
        if (result) {
          const state: CrumbState = { ...result, fetchedAt: Date.now() }
          saveCachedState(state)
          console.log(`[crumb] strategy 3 success (home → ${host}): ${result.crumb}`)
          return state
        }
      } catch { /* try next */ }
    }
  } catch { /* fall through */ }

  throw new Error('All crumb fetch strategies failed — Yahoo Finance may be blocking this IP. Try again in 15+ minutes.')
}

// ── Public API ────────────────────────────────────────────────────────────

export async function getCrumbState(): Promise<CrumbState> {
  const now = Date.now()
  if (_state && now - _state.fetchedAt < CRUMB_TTL_MS) return _state

  if (_refreshPromise) return _refreshPromise

  _refreshPromise = doRefresh()
    .then(state => { _state = state; return state })
    .catch(err => { console.error('[crumb] refresh failed:', err); throw err })
    .finally(() => { _refreshPromise = null })

  return _refreshPromise
}

export async function invalidateAndRefresh(): Promise<CrumbState> {
  _state = null
  return getCrumbState()
}

export function mergeResponseCookies(setCookieHeader: string | string[] | undefined): void {
  if (!_state || !setCookieHeader) return
  _state.cookieJar = mergeCookieJar(_state.cookieJar, setCookieHeader)
}
