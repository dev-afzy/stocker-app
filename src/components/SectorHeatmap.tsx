import { useEffect, useState } from 'react'

interface SectorRow {
  sector: string
  symbol: string
  dayReturn: number
  price: number
}

function pct(v: number | null) {
  if (v == null) return '—'
  return `${v >= 0 ? '+' : ''}${(v * 100).toFixed(2)}%`
}

function heatColor(v: number | null): string {
  if (v == null) return 'bg-slate-800 border-slate-700'
  if (v > 0.02)  return 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
  if (v > 0.005) return 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
  if (v > 0)     return 'bg-emerald-500/5 border-emerald-500/10 text-emerald-500'
  if (v > -0.005)return 'bg-red-500/5 border-red-500/10 text-red-500'
  if (v > -0.02) return 'bg-red-500/10 border-red-500/20 text-red-400'
  return 'bg-red-500/20 border-red-500/40 text-red-300'
}

export default function SectorHeatmap() {
  const [sectors, setSectors] = useState<SectorRow[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetch('/groww/sectors')
      .then(r => r.json())
      .then((d: SectorRow[]) => setSectors(d))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  if (loading) {
    return (
      <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="card p-3 animate-pulse">
            <div className="h-2.5 bg-slate-800 rounded w-16 mb-2" />
            <div className="h-4 bg-slate-800 rounded w-12" />
          </div>
        ))}
      </div>
    )
  }

  if (!sectors.length) return null

  return (
    <div className="card p-4">
      <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">NSE Sector ETFs (Today)</p>
      <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
        {sectors.map(s => (
          <div key={s.sector} className={`p-3 rounded-xl border ${heatColor(s.dayReturn)}`}>
            <p className="text-xs font-medium truncate mb-1">{s.sector}</p>
            <p className="text-sm font-bold mono">{pct(s.dayReturn)}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
