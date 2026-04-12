import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import type { AnalystRecommendation, RecommendationTrend, FinancialData } from '../lib/types'
import { ArrowUpCircle, ArrowDownCircle, MinusCircle } from 'lucide-react'

interface Props {
  trend: RecommendationTrend[]
  upgrades: AnalystRecommendation[]
  financial: FinancialData | null
  loading: boolean
}

function ActionIcon({ action }: { action: string }) {
  if (action === 'up' || action === 'init') return <ArrowUpCircle className="w-4 h-4 text-emerald-400 shrink-0" />
  if (action === 'down') return <ArrowDownCircle className="w-4 h-4 text-red-400 shrink-0" />
  return <MinusCircle className="w-4 h-4 text-yellow-400 shrink-0" />
}

function GradeChip({ grade }: { grade: string | null }) {
  if (!grade) return null
  const lower = grade.toLowerCase()
  const color = ['buy', 'overweight', 'outperform', 'strong buy'].includes(lower)
    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
    : ['sell', 'underperform', 'underweight', 'strong sell'].includes(lower)
      ? 'bg-red-500/15 text-red-400 border-red-500/30'
      : 'bg-slate-700/50 text-slate-400 border-slate-600'
  return <span className={`text-xs px-2 py-0.5 rounded border font-medium ${color}`}>{grade}</span>
}

export default function AnalystPanel({ trend, upgrades, financial, loading }: Props) {
  if (loading) return <div className="flex items-center justify-center py-16 text-slate-500 text-sm">Loading analyst data…</div>
  if (!trend.length && !upgrades.length) return <div className="py-16 text-center text-slate-600 text-sm">No analyst data available.</div>

  const chartData = trend.map(t => ({
    period: t.period === '0m' ? 'Now' : t.period === '-1m' ? '1m ago' : t.period === '-2m' ? '2m ago' : '3m ago',
    'Strong Buy': t.strongBuy,
    'Buy':        t.buy,
    'Hold':       t.hold,
    'Sell':       t.sell,
    'Strong Sell':t.strongSell,
  })).reverse()

  const consensus = financial?.recommendationKey ?? null
  const mean = financial?.recommendationMean ?? null
  const count = financial?.numberOfAnalystOpinions ?? null
  const targetMean = financial?.targetMeanPrice ?? null
  const targetHigh = financial?.targetHighPrice ?? null
  const targetLow  = financial?.targetLowPrice ?? null

  return (
    <div className="space-y-4">
      {/* Consensus banner */}
      {consensus && (
        <div className="card p-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="label mb-1">Analyst Consensus</p>
            <GradeChip grade={consensus.replace('_', ' ').toUpperCase()} />
            {count && <span className="text-xs text-slate-500 ml-2">({count} analysts)</span>}
            {mean && <p className="text-xs text-slate-500 mt-1">Mean rating: {mean.toFixed(1)} / 5</p>}
          </div>
          {targetMean && (
            <div className="text-right">
              <p className="label mb-1">Price Target</p>
              <p className="text-xl font-bold text-blue-400 mono">₹{targetMean.toFixed(2)}</p>
              <p className="text-xs text-slate-500">
                {targetLow != null ? `₹${targetLow.toFixed(0)}` : '—'} – {targetHigh != null ? `₹${targetHigh.toFixed(0)}` : '—'}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Trend chart */}
      {chartData.length > 0 && (
        <div className="card p-4">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-4">Recommendation Trend</p>
          <ResponsiveContainer width="100%" height={180}>
            <BarChart data={chartData} margin={{ top: 4, right: 0, left: 0, bottom: 0 }} barCategoryGap="20%">
              <XAxis dataKey="period" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} width={24} />
              <Tooltip
                contentStyle={{ backgroundColor: '#1e293b', border: '1px solid #334155', borderRadius: '8px', fontSize: '12px' }}
                labelStyle={{ color: '#94a3b8' }}
              />
              <Legend wrapperStyle={{ fontSize: '10px' }} />
              <Bar dataKey="Strong Buy"  stackId="a" fill="#10b981" />
              <Bar dataKey="Buy"         stackId="a" fill="#22c55e" />
              <Bar dataKey="Hold"        stackId="a" fill="#eab308" />
              <Bar dataKey="Sell"        stackId="a" fill="#f97316" />
              <Bar dataKey="Strong Sell" stackId="a" fill="#ef4444" radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Recent upgrades/downgrades */}
      {upgrades.length > 0 && (
        <div className="card p-4">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Recent Rating Changes</p>
          <div className="space-y-2">
            {upgrades.slice(0, 15).map((u, i) => (
              <div key={i} className="flex items-start gap-3 py-2 border-b border-slate-800/60 last:border-0">
                <ActionIcon action={u.action} />
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-300">{u.firm}</span>
                    {u.fromGrade && <><GradeChip grade={u.fromGrade} /><span className="text-slate-600 text-xs">→</span></>}
                    <GradeChip grade={u.toGrade} />
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">{u.date}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
