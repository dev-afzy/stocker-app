import { useEffect, useState } from 'react'
import { TrendingUp, TrendingDown } from 'lucide-react'
import { fetchQuoteBatch } from '../lib/yahoo/quote'
import type { StockQuote } from '../lib/types'
import { INDIAN_INDICES } from '../lib/yahoo/symbols'

export default function MarketOverview() {
  const [quotes, setQuotes] = useState<Map<string, StockQuote>>(new Map())
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetchQuoteBatch(INDIAN_INDICES.map(i => i.symbol))
      .then(setQuotes)
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  if (loading) {
    return (
      <div className="flex gap-3">
        {INDIAN_INDICES.map(idx => (
          <div key={idx.symbol} className="card px-4 py-3 flex-1 animate-pulse">
            <div className="h-3 bg-slate-800 rounded w-16 mb-2" />
            <div className="h-5 bg-slate-800 rounded w-24" />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="flex gap-3 overflow-x-auto pb-1">
      {INDIAN_INDICES.map(idx => {
        const q = quotes.get(idx.symbol.toUpperCase()) ?? quotes.get(idx.symbol)
        if (!q) return null
        const up = q.regularMarketChange >= 0
        return (
          <div key={idx.symbol} className="card px-4 py-3 flex-1 min-w-[140px]">
            <p className="text-xs text-slate-500 mb-1">{idx.shortName}</p>
            <p className="text-base font-bold text-slate-100 mono">
              {q.regularMarketPrice.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
            </p>
            <div className={`flex items-center gap-1 text-xs font-semibold ${up ? 'text-emerald-400' : 'text-red-400'}`}>
              {up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
              {up ? '+' : ''}{q.regularMarketChange.toFixed(2)} ({q.regularMarketChangePercent.toFixed(2)}%)
            </div>
          </div>
        )
      })}
    </div>
  )
}
