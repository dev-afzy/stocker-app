// ─────────────────────────────────────────────────────────────────────────────
// Fundamentals — Finnhub API via /finnhub/* proxy
// ─────────────────────────────────────────────────────────────────────────────

import { NetworkError, SymbolNotFoundError } from '../types'
import type {
  CompanyProfile, FinancialData, KeyStatistics, EarningsData,
  DividendData, AnalystRecommendation, RecommendationTrend,
  InstitutionalHolder, MajorHolder,
} from '../types'
import { getCache, setCache } from '../cache'

const PROXY_BASE = (import.meta.env.VITE_YF_PROXY_BASE as string | undefined) ?? ''

const TTL = {
  profile:    24 * 3600_000,
  financials: 6  * 3600_000,
  earnings:   3600_000,
  analyst:    3600_000,
}

async function finnhubFetch<T>(path: string): Promise<T> {
  const res = await fetch(`${PROXY_BASE}${path}`)
  if (res.status === 404) {
    const sym = path.match(/symbol=([^&]+)/)?.[1] ?? 'UNKNOWN'
    throw new SymbolNotFoundError(sym)
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as Record<string, unknown>
    throw new NetworkError(String(body['error'] ?? `HTTP ${res.status}`), res.status)
  }
  return res.json() as Promise<T>
}

// ── Company Profile ───────────────────────────────────────────────────────────

export async function fetchCompanyProfile(symbol: string): Promise<CompanyProfile> {
  const key = `nse_profile_${symbol.toUpperCase()}`
  const cached = getCache<CompanyProfile>(key)
  if (cached) return cached

  const data = await finnhubFetch<CompanyProfile>(`/finnhub/profile?symbol=${encodeURIComponent(symbol)}`)
  setCache(key, data, TTL.profile)
  return data
}

// ── Financial Data ────────────────────────────────────────────────────────────

interface FinancialsResponse { financials: FinancialData; keyStats: KeyStatistics }

async function fetchFinancialsRaw(symbol: string): Promise<FinancialsResponse> {
  const key = `nse_fin_${symbol.toUpperCase()}`
  const cached = getCache<FinancialsResponse>(key)
  if (cached) return cached

  const data = await finnhubFetch<FinancialsResponse>(`/finnhub/financials?symbol=${encodeURIComponent(symbol)}`)
  setCache(key, data, TTL.financials)
  return data
}

export async function fetchFinancialData(symbol: string): Promise<FinancialData> {
  return (await fetchFinancialsRaw(symbol)).financials
}

export async function fetchKeyStatistics(symbol: string): Promise<KeyStatistics> {
  return (await fetchFinancialsRaw(symbol)).keyStats
}

// ── Earnings ──────────────────────────────────────────────────────────────────

export async function fetchEarningsData(symbol: string): Promise<EarningsData> {
  const key = `nse_earn_${symbol.toUpperCase()}`
  const cached = getCache<EarningsData>(key)
  if (cached) return cached

  const data = await finnhubFetch<EarningsData>(`/finnhub/earnings?symbol=${encodeURIComponent(symbol)}`)
  setCache(key, data, TTL.earnings)
  return data
}

// ── Analyst / Recommendation trend ───────────────────────────────────────────

export async function fetchRecommendationTrend(symbol: string): Promise<RecommendationTrend[]> {
  const key = `nse_rec_${symbol.toUpperCase()}`
  const cached = getCache<RecommendationTrend[]>(key)
  if (cached) return cached

  const data = await finnhubFetch<RecommendationTrend[]>(`/finnhub/recommendations?symbol=${encodeURIComponent(symbol)}`)
  setCache(key, data, TTL.analyst)
  return data
}

// Finnhub doesn't expose individual analyst upgrades on free tier — return empty
export async function fetchAnalystRecommendations(_symbol: string): Promise<AnalystRecommendation[]> {
  return []
}

// ── Not available on Finnhub free tier — return empty shapes ─────────────────

export async function fetchDividendData(symbol: string): Promise<DividendData> {
  return {
    symbol: symbol.toUpperCase(),
    trailingAnnualDividendRate: null,
    trailingAnnualDividendYield: null,
    dividendRate: null,
    dividendYield: null,
    exDividendDate: null,
    payoutRatio: null,
    fiveYearAvgDividendYield: null,
    lastDividendValue: null,
    lastDividendDate: null,
    history: [],
  }
}

export async function fetchInstitutionalHolders(_symbol: string): Promise<{ holders: InstitutionalHolder[]; summary: MajorHolder }> {
  return {
    holders: [],
    summary: {
      insidersPercentHeld: null,
      institutionsPercentHeld: null,
      institutionsFloatPercentHeld: null,
      institutionsCount: null,
    },
  }
}
