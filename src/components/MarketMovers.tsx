import { useState, useEffect } from 'react'
import { TrendingUp, TrendingDown, Flame } from 'lucide-react'
import type { MarketMover } from '../lib/types'
import { useNavigate } from 'react-router-dom'

type Tab = 'gainers' | 'losers' | 'active'

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'gainers', label: 'Top Gainers',   icon: <TrendingUp className="w-3.5 h-3.5" /> },
  { id: 'losers',  label: 'Top Losers',    icon: <TrendingDown className="w-3.5 h-3.5" /> },
  { id: 'active',  label: 'Most Active',   icon: <Flame className="w-3.5 h-3.5" /> },
]

function MoverRow({ m, onClick }: { m: MarketMover; onClick: () => void }) {
  const up = m.regularMarketChange >= 0
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center justify-between px-4 py-2.5 hover:bg-slate-800/50 transition-colors border-b border-slate-800/60 last:border-0 text-left"
    >
      <div className="min-w-0">
        <p className="text-sm font-semibold text-slate-200 mono">{m.symbol}</p>
        {m.shortName && m.shortName !== m.symbol && (
          <p className="text-xs text-slate-500 truncate max-w-[160px]">{m.shortName}</p>
        )}
      </div>
      <div className="text-right shrink-0 ml-3">
        <p className="text-sm font-bold text-slate-100 mono">
          ₹{m.regularMarketPrice.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
        </p>
        <p className={`text-xs font-semibold ${up ? 'text-emerald-400' : 'text-red-400'}`}>
          {up ? '+' : ''}{m.regularMarketChangePercent.toFixed(2)}%
        </p>
      </div>
    </button>
  )
}

interface MoversData {
  gainers: MarketMover[]
  losers: MarketMover[]
  active: MarketMover[]
}

export default function MarketMovers() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<Tab>('gainers')
  const [moversData, setMoversData] = useState<MoversData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  useEffect(() => {
    fetch('/groww/movers')
      .then(r => r.json())
      .then((d: MoversData) => { setMoversData(d); setError(false) })
      .catch(() => setError(true))
      .finally(() => setLoading(false))
  }, [])

  const movers = moversData?.[tab] ?? []

  return (
    <div className="card overflow-hidden">
      {/* Tabs */}
      <div className="flex border-b border-slate-800">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex items-center gap-1.5 px-4 py-3 text-xs font-semibold transition-colors flex-1 justify-center ${
              tab === t.id
                ? 'text-slate-100 border-b-2 border-blue-500 bg-slate-800/30'
                : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {loading && (
        <div className="flex items-center justify-center py-8 text-slate-500 text-sm">Loading…</div>
      )}

      {!loading && error && (
        <div className="py-8 text-center text-slate-600 text-sm">
          Market data temporarily unavailable.
        </div>
      )}

      {!loading && !error && movers.length === 0 && (
        <div className="py-8 text-center text-slate-600 text-sm">No data.</div>
      )}

      {!loading && movers.map(m => (
        <MoverRow
          key={m.symbol}
          m={m}
          onClick={() => navigate(`/?symbol=${encodeURIComponent(m.symbol + '.NS')}&name=${encodeURIComponent(m.shortName ?? m.symbol)}`)}
        />
      ))}
    </div>
  )
}
