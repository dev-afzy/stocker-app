import { useState, useRef, useEffect, useCallback } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { Search, TrendingUp, TrendingDown, Loader2, AlertCircle, X } from 'lucide-react'
import { fetchQuote } from '../lib/yahoo/quote'
import { fetchHistory } from '../lib/yahoo/history'
import { searchSymbols } from '../lib/yahoo/search'
import {
  fetchCompanyProfile,
  fetchFinancialData,
  fetchKeyStatistics,
  fetchEarningsData,
  fetchAnalystRecommendations,
  fetchRecommendationTrend,
  fetchInstitutionalHolders,
} from '../lib/yahoo/fundamentals'
import { fetchStockNews } from '../lib/yahoo/news'
import { fetchOptionChain, fetchOptionExpirations } from '../lib/yahoo/options'
import { resolveSymbol } from '../lib/yahoo/symbols'
import { analyseStock } from '../lib/analysis'
import type { StockQuote, SearchResult } from '../lib/types'
import type { StockAnalysis } from '../lib/analysis'
import type {
  CompanyProfile, FinancialData, KeyStatistics, EarningsData,
  AnalystRecommendation, RecommendationTrend, InstitutionalHolder,
  MajorHolder, NewsArticle, OptionChain,
} from '../lib/types'
import PriceChart from '../components/PriceChart'
import AnalysisPanel from '../components/AnalysisPanel'
import FundamentalsPanel from '../components/FundamentalsPanel'
import EarningsPanel from '../components/EarningsPanel'
import NewsPanel from '../components/NewsPanel'
import OptionsPanel from '../components/OptionsPanel'
import AnalystPanel from '../components/AnalystPanel'
import HoldersPanel from '../components/HoldersPanel'

type DetailTab = 'fundamentals' | 'earnings' | 'news' | 'options' | 'analysts' | 'holders'

const DETAIL_TABS: { id: DetailTab; label: string }[] = [
  { id: 'fundamentals', label: 'Fundamentals' },
  { id: 'earnings',     label: 'Earnings' },
  { id: 'news',         label: 'News' },
  { id: 'options',      label: 'Options' },
  { id: 'analysts',     label: 'Analysts' },
  { id: 'holders',      label: 'Holders' },
]

function fmt(n: number) {
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function fmtLarge(n: number | null) {
  if (n == null) return '—'
  if (n >= 1e11) return `₹${(n / 1e11).toFixed(2)}L Cr`
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`
  return `₹${n.toLocaleString('en-IN')}`
}

function MetricBox({ label, value, subvalue }: { label: string; value: string; subvalue?: string }) {
  return (
    <div className="text-center">
      <p className="text-xs text-slate-500 mb-0.5">{label}</p>
      <p className="text-sm font-semibold text-slate-200 mono">{value}</p>
      {subvalue && <p className="text-xs text-slate-600 mono">{subvalue}</p>}
    </div>
  )
}

export default function SearchPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()

  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<SearchResult[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [loadingSuggestions, setLoadingSuggestions] = useState(false)

  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null)
  const [selectedName, setSelectedName] = useState<string>('')

  // Core data
  const [quote, setQuote] = useState<StockQuote | null>(null)
  const [analysis, setAnalysis] = useState<StockAnalysis | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Detail panel data
  const [activeTab, setActiveTab] = useState<DetailTab>('fundamentals')
  const [profile, setProfile] = useState<CompanyProfile | null>(null)
  const [financials, setFinancials] = useState<FinancialData | null>(null)
  const [stats, setStats] = useState<KeyStatistics | null>(null)
  const [earnings, setEarnings] = useState<EarningsData | null>(null)
  const [analystRecs, setAnalystRecs] = useState<AnalystRecommendation[]>([])
  const [recTrend, setRecTrend] = useState<RecommendationTrend[]>([])
  const [holders, setHolders] = useState<InstitutionalHolder[]>([])
  const [majorHolder, setMajorHolder] = useState<MajorHolder | null>(null)
  const [news, setNews] = useState<NewsArticle[]>([])
  const [optionChain, setOptionChain] = useState<OptionChain | null>(null)
  const [optionExpirations, setOptionExpirations] = useState<number[]>([])
  const [detailLoading, setDetailLoading] = useState(false)

  const searchRef = useRef<HTMLDivElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Close suggestions on outside click
  useEffect(() => {
    function handler(e: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowSuggestions(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // Handle ?symbol= param from trending page
  useEffect(() => {
    const sym = searchParams.get('symbol')
    const name = searchParams.get('name') ?? ''
    if (sym) {
      setQuery(sym)
      loadStock(sym, name)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const searchSuggestions = useCallback(async (q: string) => {
    if (q.length < 2) { setSuggestions([]); return }
    setLoadingSuggestions(true)
    try {
      const results = await searchSymbols(q, 8)
      // Prefer .NS / .BO results
      const sorted = results.sort((a, b) => {
        const aIn = a.symbol.endsWith('.NS') || a.symbol.endsWith('.BO') ? 0 : 1
        const bIn = b.symbol.endsWith('.NS') || b.symbol.endsWith('.BO') ? 0 : 1
        return aIn - bIn
      })
      setSuggestions(sorted)
      setShowSuggestions(true)
    } catch { /* silent */ }
    finally { setLoadingSuggestions(false) }
  }, [])

  function handleInput(value: string) {
    setQuery(value)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => searchSuggestions(value), 400)
  }

  async function loadStock(rawSymbol: string, name: string) {
    const symbol = resolveSymbol(rawSymbol)
    setShowSuggestions(false)
    setSelectedSymbol(symbol)
    setSelectedName(name || symbol)
    setLoading(true)
    setError(null)
    setQuote(null)
    setAnalysis(null)
    setActiveTab('fundamentals')

    // Reset detail state
    setProfile(null); setFinancials(null); setStats(null); setEarnings(null)
    setAnalystRecs([]); setRecTrend([]); setHolders([]); setMajorHolder(null)
    setNews([]); setOptionChain(null); setOptionExpirations([])

    try {
      const [q, candles] = await Promise.all([
        fetchQuote(symbol),
        fetchHistory(symbol, { interval: '1d', range: '1y' }),
      ])
      setQuote(q)
      setAnalysis(analyseStock(candles))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load stock data.')
    } finally {
      setLoading(false)
    }

    // Load detail data in background
    loadDetailData(symbol)
  }

  async function loadDetailData(symbol: string) {
    setDetailLoading(true)
    try {
      const [prof, fin, ks, earn, arecs, rtend, holders, major, newsItems, expirations] = await Promise.allSettled([
        fetchCompanyProfile(symbol),
        fetchFinancialData(symbol),
        fetchKeyStatistics(symbol),
        fetchEarningsData(symbol),
        fetchAnalystRecommendations(symbol),
        fetchRecommendationTrend(symbol),
        fetchInstitutionalHolders(symbol),
        Promise.resolve(null as MajorHolder | null), // major holders from same call — handled below
        fetchStockNews(symbol, 20),
        fetchOptionExpirations(symbol),
      ])

      if (prof.status === 'fulfilled') setProfile(prof.value)
      if (fin.status === 'fulfilled') setFinancials(fin.value)
      if (ks.status === 'fulfilled') setStats(ks.value)
      if (earn.status === 'fulfilled') setEarnings(earn.value)
      if (arecs.status === 'fulfilled') setAnalystRecs(arecs.value)
      if (rtend.status === 'fulfilled') setRecTrend(rtend.value)
      if (holders.status === 'fulfilled') {
        setHolders(holders.value.holders)
        setMajorHolder(holders.value.summary)
      }
      if (newsItems.status === 'fulfilled') setNews(newsItems.value)
      if (expirations.status === 'fulfilled') {
        setOptionExpirations(expirations.value)
        // Auto-load first expiry chain
        if (expirations.value.length > 0) {
          loadOptionChain(symbol, expirations.value[0])
        }
      }
    } catch { /* detail data is non-critical */ }
    finally { setDetailLoading(false) }
  }

  async function loadOptionChain(symbol: string, expiry: number) {
    try {
      const chain = await fetchOptionChain(symbol, expiry)
      setOptionChain(chain)
    } catch { setOptionChain(null) }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (query.trim()) {
      const sym = query.trim().split('—')[0].trim()
      loadStock(sym, sym)
    }
  }

  const changePositive = quote ? quote.regularMarketChange >= 0 : false
  const marketStateLabel = quote
    ? ({ REGULAR: 'Market Open', PRE: 'Pre-Market', PREPRE: 'Pre-Market', POST: 'Post-Market', POSTPOST: 'Post-Market', CLOSED: 'Market Closed' } as Record<string, string>)[quote.marketState] ?? quote.marketState
    : ''

  return (
    <div className="space-y-6">
      {/* Search bar */}
      <div ref={searchRef} className="relative max-w-2xl mx-auto">
        <form onSubmit={handleSearchSubmit}>
          <div className="relative">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={e => handleInput(e.target.value)}
              onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
              placeholder="Search NSE / BSE stocks… e.g. RELIANCE.NS, TCS, HDFC Bank"
              className="w-full bg-slate-900 border border-slate-700 rounded-xl pl-12 pr-12 py-3.5 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/30 transition-all text-sm"
            />
            {query && (
              <button type="button" onClick={() => { setQuery(''); setSuggestions([]); setShowSuggestions(false) }}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </form>

        {showSuggestions && (
          <div className="absolute top-full left-0 right-0 mt-1 bg-slate-900 border border-slate-700 rounded-xl shadow-xl overflow-hidden z-50">
            {loadingSuggestions && (
              <div className="flex items-center gap-2 px-4 py-3 text-slate-400 text-sm">
                <Loader2 className="w-4 h-4 animate-spin" /> Searching…
              </div>
            )}
            {!loadingSuggestions && suggestions.map(s => (
              <button key={s.symbol}
                onClick={() => { setQuery(s.symbol); loadStock(s.symbol, s.shortname ?? s.symbol) }}
                className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-800 transition-colors text-left border-b border-slate-800 last:border-0">
                <div>
                  <p className="text-sm font-semibold text-slate-100 mono">{s.symbol}</p>
                  <p className="text-xs text-slate-400">{s.shortname ?? s.longname}</p>
                </div>
                <div className="text-right text-xs text-slate-600 shrink-0 ml-2">
                  <p>{s.exchDisp}</p>
                  <p>{s.typeDisp}</p>
                </div>
              </button>
            ))}
            {!loadingSuggestions && suggestions.length === 0 && (
              <p className="px-4 py-3 text-sm text-slate-500">No results. Try adding .NS or .BO suffix.</p>
            )}
          </div>
        )}
      </div>

      {/* Hint chips */}
      {!selectedSymbol && !loading && (
        <div className="flex flex-wrap gap-2 justify-center">
          {[
            { symbol: 'RELIANCE.NS', name: 'Reliance' },
            { symbol: 'TCS.NS',      name: 'TCS' },
            { symbol: 'HDFCBANK.NS', name: 'HDFC Bank' },
            { symbol: 'INFOSYS.NS',  name: 'Infosys' },
            { symbol: 'NTPC.NS',     name: 'NTPC' },
            { symbol: 'SBIN.NS',     name: 'SBI' },
          ].map(s => (
            <button key={s.symbol}
              onClick={() => { setQuery(s.symbol); loadStock(s.symbol, s.name) }}
              className="px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-full text-sm text-slate-400 hover:text-slate-200 hover:border-slate-600 transition-colors">
              {s.name}
            </button>
          ))}
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="flex flex-col items-center justify-center py-20 gap-3">
          <Loader2 className="w-8 h-8 animate-spin text-blue-400" />
          <p className="text-slate-400 text-sm">Fetching data and running analysis…</p>
        </div>
      )}

      {/* Error */}
      {error && !loading && (
        <div className="max-w-xl mx-auto flex items-start gap-3 p-4 bg-red-500/10 border border-red-500/20 rounded-xl text-sm text-red-300">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold mb-1">Error loading stock</p>
            <p className="text-xs">{error}</p>
            <p className="text-xs text-red-400/70 mt-1">Make sure the proxy server is running: <code>npm run dev</code></p>
          </div>
        </div>
      )}

      {/* Results */}
      {quote && analysis && !loading && (
        <div className="space-y-4">
          {/* Stock header */}
          <div className="card p-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <h1 className="text-2xl font-bold text-slate-100 mono">{quote.symbol}</h1>
                  <span className="text-slate-400 text-sm">{quote.shortName}</span>
                  <span className={`text-xs px-2 py-0.5 rounded-full border ${
                    quote.marketState === 'REGULAR'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                      : 'bg-slate-700 border-slate-600 text-slate-400'
                  }`}>
                    {marketStateLabel}
                  </span>
                </div>
                <div className="flex items-baseline gap-3">
                  <span className="text-3xl font-bold text-slate-100 mono">{fmt(quote.regularMarketPrice)}</span>
                  <span className={`flex items-center gap-1 text-base font-semibold ${changePositive ? 'text-emerald-400' : 'text-red-400'}`}>
                    {changePositive ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                    {changePositive ? '+' : ''}{fmt(quote.regularMarketChange)} ({changePositive ? '+' : ''}{quote.regularMarketChangePercent.toFixed(2)}%)
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  {new Date(quote.regularMarketTime * 1000).toLocaleString('en-IN')} · {quote.exchange} · {quote.currency}
                </p>
              </div>

              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <MetricBox label="Open"     value={fmt(quote.regularMarketOpen)} />
                <MetricBox label="High"     value={fmt(quote.regularMarketDayHigh)} />
                <MetricBox label="Low"      value={fmt(quote.regularMarketDayLow)} />
                <MetricBox label="Prev"     value={fmt(quote.regularMarketPreviousClose)} />
                <MetricBox label="Vol"      value={quote.regularMarketVolume.toLocaleString('en-IN')} />
                <MetricBox label="Mkt Cap"  value={fmtLarge(quote.marketCap)} />
                <MetricBox label="P/E"      value={quote.trailingPE != null ? quote.trailingPE.toFixed(1) : '—'} subvalue={quote.forwardPE != null ? `Fwd ${quote.forwardPE.toFixed(1)}` : undefined} />
                <MetricBox label="52W H/L"  value={`${fmt(quote.fiftyTwoWeekHigh)} / ${fmt(quote.fiftyTwoWeekLow)}`} />
                {quote.dividendYield != null && (
                  <MetricBox label="Div Yield" value={`${(quote.dividendYield * 100).toFixed(2)}%`} />
                )}
              </div>
            </div>
          </div>

          {/* Chart + Analysis grid */}
          <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
            <div className="xl:col-span-3 card p-4">
              <h2 className="text-sm font-semibold text-slate-300 mb-4">Price Chart (1 Year Daily)</h2>
              <PriceChart data={analysis.chartData} symbol={quote.symbol} />
            </div>
            <div className="xl:col-span-2">
              <AnalysisPanel analysis={analysis} symbol={quote.symbol} />
            </div>
          </div>

          {/* Detail tabs */}
          <div className="card overflow-hidden">
            {/* Tab bar */}
            <div className="flex border-b border-slate-800 overflow-x-auto">
              {DETAIL_TABS.map(t => (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`px-5 py-3 text-sm font-medium whitespace-nowrap transition-colors ${
                    activeTab === t.id
                      ? 'text-slate-100 border-b-2 border-blue-500 bg-slate-800/30'
                      : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Tab content */}
            <div className="p-4">
              {activeTab === 'fundamentals' && (
                <FundamentalsPanel profile={profile} financials={financials} stats={stats} loading={detailLoading && !profile && !financials} />
              )}
              {activeTab === 'earnings' && (
                <EarningsPanel data={earnings} loading={detailLoading && !earnings} />
              )}
              {activeTab === 'news' && (
                <NewsPanel articles={news} loading={detailLoading && news.length === 0} />
              )}
              {activeTab === 'options' && (
                <OptionsPanel
                  chain={optionChain}
                  expirations={optionExpirations}
                  loading={detailLoading && optionExpirations.length === 0}
                  onSelectExpiry={ts => selectedSymbol && loadOptionChain(selectedSymbol, ts)}
                />
              )}
              {activeTab === 'analysts' && (
                <AnalystPanel
                  trend={recTrend}
                  upgrades={analystRecs}
                  financial={financials}
                  loading={detailLoading && recTrend.length === 0}
                />
              )}
              {activeTab === 'holders' && (
                <HoldersPanel institutional={holders} major={majorHolder} loading={detailLoading && holders.length === 0} />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Empty state */}
      {!selectedSymbol && !loading && !error && (
        <div className="text-center py-20 text-slate-600">
          <Search className="w-12 h-12 mx-auto mb-4 opacity-20" />
          <p className="text-lg font-medium">Search any NSE or BSE stock</p>
          <p className="text-sm mt-1">Real-time analysis · Fundamentals · News · Options · Analysts · Holders</p>
          <p className="text-xs mt-3 text-slate-700">Use <code className="text-slate-600">.NS</code> for NSE · <code className="text-slate-600">.BO</code> for BSE</p>
        </div>
      )}
    </div>
  )
}
