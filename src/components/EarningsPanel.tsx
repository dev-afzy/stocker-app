import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, Cell } from 'recharts'
import type { EarningsData } from '../lib/types'

interface Props { data: EarningsData | null; loading: boolean }

function fmt(n: number | null) {
  return n != null ? `₹${n.toFixed(2)}` : '—'
}

export default function EarningsPanel({ data, loading }: Props) {
  if (loading) return <div className="flex items-center justify-center py-16 text-slate-500 text-sm">Loading earnings…</div>
  if (!data || data.earningsHistory.length === 0) return <div className="py-16 text-center text-slate-600 text-sm">No earnings data available.</div>

  const chartData = data.earningsHistory.map(h => ({
    quarter: h.quarter,
    actual: h.epsActual,
    estimate: h.epsEstimate,
    surprise: h.surprisePercent,
    beat: (h.epsActual ?? 0) >= (h.epsEstimate ?? 0),
  }))

  const nextDate = data.earningsDate?.[0]
    ? new Date(data.earningsDate[0] * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : null

  return (
    <div className="space-y-4">
      {/* Next earnings */}
      {nextDate && (
        <div className="card p-3 flex items-center justify-between">
          <span className="text-sm text-slate-400">Next Earnings Date</span>
          <div className="text-right">
            <p className="text-sm font-bold text-yellow-400">{nextDate}</p>
            {data.earningsAverage != null && (
              <p className="text-xs text-slate-500">EPS Est: {fmt(data.earningsAverage)}</p>
            )}
          </div>
        </div>
      )}

      {/* EPS beat/miss chart */}
      <div className="card p-4">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-4">Quarterly EPS — Actual vs Estimate</p>
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 0 }} barCategoryGap="30%">
            <XAxis dataKey="quarter" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} width={48}
              tickFormatter={v => `₹${v.toFixed(1)}`} />
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null
                const d = payload[0]?.payload
                return (
                  <div className="bg-slate-800 border border-slate-700 rounded-lg p-3 text-xs">
                    <p className="text-slate-300 font-semibold mb-1">{label}</p>
                    <p className="text-emerald-400">Actual: {fmt(d?.actual)}</p>
                    <p className="text-slate-400">Estimate: {fmt(d?.estimate)}</p>
                    {d?.surprise != null && (
                      <p className={d.surprise >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                        Surprise: {d.surprise >= 0 ? '+' : ''}{d.surprise.toFixed(1)}%
                      </p>
                    )}
                  </div>
                )
              }}
            />
            <ReferenceLine y={0} stroke="#334155" />
            <Bar dataKey="estimate" fill="#334155" radius={[2, 2, 0, 0]} name="Estimate" />
            <Bar dataKey="actual" radius={[2, 2, 0, 0]} name="Actual">
              {chartData.map((entry, i) => (
                <Cell key={i} fill={entry.beat ? '#10b981' : '#ef4444'} fillOpacity={0.85} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
        <div className="flex gap-4 mt-2 text-xs text-slate-500">
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-slate-600 inline-block" />Estimate</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-emerald-500 inline-block" />Beat</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-red-500 inline-block" />Miss</span>
        </div>
      </div>

      {/* History table */}
      <div className="card p-4">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Earnings History</p>
        <table className="w-full text-xs">
          <thead>
            <tr className="text-slate-500 border-b border-slate-800">
              <th className="text-left pb-2">Quarter</th>
              <th className="text-right pb-2">Actual EPS</th>
              <th className="text-right pb-2">Est. EPS</th>
              <th className="text-right pb-2">Surprise</th>
            </tr>
          </thead>
          <tbody>
            {data.earningsHistory.map((h, i) => (
              <tr key={i} className="border-b border-slate-800/60 last:border-0">
                <td className="py-2 text-slate-400">{h.quarter}</td>
                <td className={`py-2 text-right font-semibold mono ${(h.epsActual ?? 0) >= (h.epsEstimate ?? 0) ? 'text-emerald-400' : 'text-red-400'}`}>
                  {fmt(h.epsActual)}
                </td>
                <td className="py-2 text-right text-slate-400 mono">{fmt(h.epsEstimate)}</td>
                <td className={`py-2 text-right font-semibold mono ${(h.surprisePercent ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  {h.surprisePercent != null ? `${h.surprisePercent >= 0 ? '+' : ''}${h.surprisePercent.toFixed(1)}%` : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
