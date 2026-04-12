import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RefreshCw, Loader2, AlertCircle, TrendingUp, Clock, BarChart2, Zap } from 'lucide-react'
import { fetchHistory } from '../lib/yahoo/history'
import { fetchQuoteBatch } from '../lib/yahoo/quote'
import { INDIAN_UNIVERSE } from '../lib/yahoo/symbols'
import { analyseStock, scoreTrending } from '../lib/analysis'
import type { TrendCategory, TrendingStock } from '../lib/analysis'
import TrendingCard from '../components/TrendingCard'
import MarketOverview from '../components/MarketOverview'
import SectorHeatmap from '../components/SectorHeatmap'
import MarketMovers from '../components/MarketMovers'

const CATEGORIES: { id: TrendCategory; label: string; description: string; icon: React.ReactNode; horizon: string }[] = [
  {
    id: 'intraday',
    label: 'Intra Day',
    icon: <Zap className="w-4 h-4" />,
    description: 'High momentum setups for today — strong volume, not overbought.',
    horizon: 'Same day exit',
  },
  {
    id: 'short_term',
    label: 'Short Term',
    icon: <Clock className="w-4 h-4" />,
    description: 'Clean BUY signals for 1–2 week holds.',
    horizon: '1–2 weeks',
  },
  {
    id: 'swing',
    label: 'Swing',
    icon: <BarChart2 className="w-4 h-4" />,
    description: 'Pullbacks to support in uptrends — 2–4 week swing plays.',
    horizon: '2–4 weeks',
  },
  {
    id: 'long_term',
    label: 'Long Term',
    icon: <TrendingUp className="w-4 h-4" />,
    description: 'Stocks above all major EMAs in confirmed uptrends.',
    horizon: '3+ months',
  },
]

export default function TrendingPage() {
  const navigate = useNavigate()
  const [activeCategory, setActiveCategory] = useState<TrendCategory>('swing')
  const [results, setResults] = useState<Partial<Record<TrendCategory, TrendingStock[]>>>({})
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const currentResults = results[activeCategory]

  async function runAnalysis() {
    setLoading(true)
    setError(null)
    setProgress(0)

    const allCategories: TrendCategory[] = ['intraday', 'short_term', 'swing', 'long_term']
    const stocks: TrendingStock[] = []
    const total = INDIAN_UNIVERSE.length

    // Batch fetch current quotes first (single request for all symbols)
    const symbols = INDIAN_UNIVERSE.map(s => s.symbol)
    let quoteMap: Awaited<ReturnType<typeof fetchQuoteBatch>> = new Map()
    try {
      quoteMap = await fetchQuoteBatch(symbols)
    } catch {
      // Non-fatal — analysis will still run from OHLCV data
    }

    // Fetch history per symbol (needed for technical analysis)
    for (let i = 0; i < INDIAN_UNIVERSE.length; i++) {
      const stock = INDIAN_UNIVERSE[i]
      try {
        const candles = await fetchHistory(stock.symbol, { range: '6mo', interval: '1d' })
        if (candles.length < 20) {
          setProgress(Math.round(((i + 1) / total) * 100))
          continue
        }

        // Patch latest close with real-time price from quote if available
        const q = quoteMap.get(stock.symbol.toUpperCase()) ?? quoteMap.get(stock.symbol)
        if (q && candles.length > 0) {
          candles[candles.length - 1].close = q.regularMarketPrice
        }

        const analysis = analyseStock(candles)
        const potentialPct = ((analysis.targetPrice - analysis.currentPrice) / analysis.currentPrice) * 100
        stocks.push({
          symbol: stock.symbol,
          name: stock.name,
          analysis,
          categoryScore: scoreTrending(analysis, activeCategory),
          potentialPct: parseFloat(potentialPct.toFixed(2)),
        })
      } catch {
        // Skip stocks that fail
      }

      setProgress(Math.round(((i + 1) / total) * 100))
    }

    // Score and bucket by category
    const categorised: Partial<Record<TrendCategory, TrendingStock[]>> = {}
    for (const cat of allCategories) {
      categorised[cat] = stocks
        .map(s => ({
          ...s,
          categoryScore: scoreTrending(s.analysis, cat),
          potentialPct: parseFloat((((s.analysis.targetPrice - s.analysis.currentPrice) / s.analysis.currentPrice) * 100).toFixed(2)),
        }))
        .sort((a, b) => b.categoryScore - a.categoryScore)
    }

    setResults(categorised)
    setLoading(false)
  }

  function goToSearch(symbol: string, name: string) {
    navigate(`/?symbol=${encodeURIComponent(symbol)}&name=${encodeURIComponent(name)}`)
  }

  const cat = CATEGORIES.find(c => c.id === activeCategory)!

  return (
    <div className="space-y-6">
      {/* Live market bar */}
      <MarketOverview />

      {/* Sector heatmap */}
      <SectorHeatmap />

      {/* Market movers + page header */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 space-y-4">
          {/* Page header */}
          <div className="flex items-start justify-between">
            <div>
              <h1 className="text-xl font-bold text-slate-100 mb-1">Trending Stocks</h1>
              <p className="text-sm text-slate-500">
                Technical analysis across {INDIAN_UNIVERSE.length} NSE stocks via Yahoo Finance
              </p>
            </div>
            <button
              onClick={runAnalysis}
              disabled={loading}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg transition-colors"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              {loading ? `Analysing… ${progress}%` : currentResults ? 'Refresh' : 'Run Analysis'}
            </button>
          </div>

          {/* Category tabs */}
          <div className="flex gap-2 overflow-x-auto pb-1">
            {CATEGORIES.map(c => (
              <button
                key={c.id}
                onClick={() => setActiveCategory(c.id)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap transition-all ${
                  activeCategory === c.id
                    ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                    : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                {c.icon}
                {c.label}
              </button>
            ))}
          </div>

          {/* Category description */}
          <div className="flex items-start gap-3 p-3 bg-slate-900/50 border border-slate-800 rounded-xl">
            <div className="p-1.5 bg-blue-500/10 border border-blue-500/20 rounded-lg text-blue-400">
              {cat.icon}
            </div>
            <div>
              <p className="text-sm text-slate-300 font-medium">
                {cat.label} — <span className="text-slate-500 font-normal">{cat.horizon}</span>
              </p>
              <p className="text-xs text-slate-500 mt-0.5">{cat.description}</p>
            </div>
          </div>

          {/* Progress bar */}
          {loading && (
            <div className="space-y-2">
              <div className="flex justify-between text-xs text-slate-500">
                <span>Fetching market data…</span>
                <span>{progress}% of {INDIAN_UNIVERSE.length} stocks</span>
              </div>
              <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-500 rounded-full transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {/* Error */}
          {error && (
            <div className="flex items-start gap-3 p-4 bg-red-500/10 border border-red-500/20 rounded-xl text-sm text-red-300">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <p>{error}</p>
            </div>
          )}

          {/* Results grid */}
          {currentResults && !loading && (
            <div>
              <p className="text-xs text-slate-500 mb-4">
                Showing {currentResults.length} stocks ranked by {cat.label.toLowerCase()} potential · Click a card for full analysis
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                {currentResults.map((stock, i) => (
                  <TrendingCard
                    key={stock.symbol}
                    stock={stock}
                    rank={i + 1}
                    onClick={() => goToSearch(stock.symbol, stock.name)}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Empty state */}
          {!currentResults && !loading && !error && (
            <div className="text-center py-24 text-slate-600">
              <TrendingUp className="w-14 h-14 mx-auto mb-4 opacity-15" />
              <p className="text-lg font-medium text-slate-500">No analysis yet</p>
              <p className="text-sm mt-1 mb-6">
                Click "Run Analysis" to scan {INDIAN_UNIVERSE.length} NSE stocks via Yahoo Finance
              </p>
              <button
                onClick={runAnalysis}
                className="px-6 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold rounded-xl transition-colors"
              >
                Run Analysis Now
              </button>
            </div>
          )}
        </div>

        {/* Market movers sidebar */}
        <div>
          <MarketMovers />
        </div>
      </div>
    </div>
  )
}
