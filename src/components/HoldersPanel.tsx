import type { InstitutionalHolder, MajorHolder } from '../lib/types'
import { Building2, Users } from 'lucide-react'

interface Props {
  institutional: InstitutionalHolder[]
  major: MajorHolder | null
  loading: boolean
}

function pct(v: number | null) { return v != null ? `${(v * 100).toFixed(2)}%` : '—' }
function cr(v: number | null) {
  if (v == null) return '—'
  if (v >= 1e11) return `₹${(v / 1e11).toFixed(1)}L Cr`
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(1)} Cr`
  return `₹${v.toLocaleString('en-IN')}`
}

function OwnershipBar({ label, pctValue, color }: { label: string; pctValue: number | null; color: string }) {
  const w = pctValue != null ? Math.min(100, pctValue * 100) : 0
  return (
    <div>
      <div className="flex justify-between text-xs mb-1">
        <span className="text-slate-400">{label}</span>
        <span className="text-slate-200 font-semibold mono">{pct(pctValue)}</span>
      </div>
      <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${w}%`, backgroundColor: color }} />
      </div>
    </div>
  )
}

export default function HoldersPanel({ institutional, major, loading }: Props) {
  if (loading) return <div className="flex items-center justify-center py-16 text-slate-500 text-sm">Loading holder data…</div>
  if (!institutional.length && !major) return <div className="py-16 text-center text-slate-600 text-sm">No holder data available.</div>

  return (
    <div className="space-y-4">
      {/* Major holders overview */}
      {major && (
        <div className="card p-4">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-4 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" /> Ownership Breakdown
          </p>
          <div className="space-y-4">
            <OwnershipBar label="Insider Ownership"      pctValue={major.insidersPercentHeld}            color="#3b82f6" />
            <OwnershipBar label="Institutional Ownership" pctValue={major.institutionsPercentHeld}         color="#8b5cf6" />
            <OwnershipBar label="Inst. Float %"          pctValue={major.institutionsFloatPercentHeld}    color="#a855f7" />
          </div>
          {major.institutionsCount && (
            <p className="text-xs text-slate-500 mt-3">{major.institutionsCount} institutions on record</p>
          )}
        </div>
      )}

      {/* Institutional holders table */}
      {institutional.length > 0 && (
        <div className="card p-4">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5" /> Top Institutional Holders
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[400px]">
              <thead>
                <tr className="text-xs text-slate-500 border-b border-slate-700">
                  <th className="text-left pb-2">Organisation</th>
                  <th className="text-right pb-2">% Held</th>
                  <th className="text-right pb-2">Shares</th>
                  <th className="text-right pb-2">Value</th>
                  <th className="text-right pb-2">Report Date</th>
                </tr>
              </thead>
              <tbody>
                {institutional.slice(0, 20).map((h, i) => (
                  <tr key={i} className="text-xs border-b border-slate-800/60 last:border-0">
                    <td className="py-2 text-slate-300 font-medium">{h.organization}</td>
                    <td className="py-2 text-right text-slate-200 mono font-semibold">{pct(h.pctHeld)}</td>
                    <td className="py-2 text-right text-slate-400 mono">{h.shares?.toLocaleString('en-IN') ?? '—'}</td>
                    <td className="py-2 text-right text-slate-400 mono">{cr(h.value)}</td>
                    <td className="py-2 text-right text-slate-500">{h.reportDate ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
