import { useState } from 'react'
import type { OptionChain } from '../lib/types'

interface Props {
  chain: OptionChain | null
  expirations: number[]
  loading: boolean
  onSelectExpiry: (ts: number) => void
}

function fmt(n: number | null) { return n != null ? n.toFixed(2) : '—' }
function fmtPct(n: number | null) { return n != null ? `${(n * 100).toFixed(1)}%` : '—' }
function fmtInt(n: number | null) { return n != null ? n.toLocaleString('en-IN') : '—' }

function ContractRow({ c, type }: { c: import('../lib/types').OptionsContract; type: 'call' | 'put' }) {
  const itm = c.inTheMoney
  const color = type === 'call' ? 'emerald' : 'red'
  return (
    <tr className={`text-xs border-b border-slate-800/60 last:border-0 ${itm ? `bg-${color}-500/5` : ''}`}>
      <td className={`py-1.5 px-2 font-semibold mono ${itm ? `text-${color}-400` : 'text-slate-400'}`}>{c.strike}</td>
      <td className="py-1.5 px-2 text-right text-slate-300 mono">{fmt(c.lastPrice)}</td>
      <td className="py-1.5 px-2 text-right text-slate-400 mono">{fmt(c.bid)}</td>
      <td className="py-1.5 px-2 text-right text-slate-400 mono">{fmt(c.ask)}</td>
      <td className="py-1.5 px-2 text-right text-slate-500 mono">{fmtInt(c.volume)}</td>
      <td className="py-1.5 px-2 text-right text-slate-500 mono">{fmtInt(c.openInterest)}</td>
      <td className="py-1.5 px-2 text-right text-blue-400 mono">{fmtPct(c.impliedVolatility)}</td>
    </tr>
  )
}

function ChainTable({ contracts, type }: { contracts: import('../lib/types').OptionsContract[]; type: 'call' | 'put' }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[500px]">
        <thead>
          <tr className="text-xs text-slate-500 border-b border-slate-700">
            <th className="text-left py-2 px-2">Strike</th>
            <th className="text-right py-2 px-2">Last</th>
            <th className="text-right py-2 px-2">Bid</th>
            <th className="text-right py-2 px-2">Ask</th>
            <th className="text-right py-2 px-2">Vol</th>
            <th className="text-right py-2 px-2">OI</th>
            <th className="text-right py-2 px-2">IV</th>
          </tr>
        </thead>
        <tbody>
          {contracts.slice(0, 20).map((c, i) => <ContractRow key={i} c={c} type={type} />)}
        </tbody>
      </table>
    </div>
  )
}

export default function OptionsPanel({ chain, expirations, loading, onSelectExpiry }: Props) {
  const [side, setSide] = useState<'calls' | 'puts'>('calls')

  if (loading) return <div className="flex items-center justify-center py-16 text-slate-500 text-sm">Loading options chain…</div>
  if (expirations.length === 0) return <div className="py-16 text-center text-slate-600 text-sm">No options data available for this stock.</div>

  return (
    <div className="space-y-4">
      {/* Expiry selector + side toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label className="text-xs text-slate-500">Expiry:</label>
          <select
            onChange={e => onSelectExpiry(Number(e.target.value))}
            className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded-lg px-3 py-1.5 focus:outline-none focus:border-blue-500"
          >
            {expirations.map(ts => (
              <option key={ts} value={ts}>
                {new Date(ts * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
              </option>
            ))}
          </select>
        </div>

        <div className="flex bg-slate-800 rounded-lg p-0.5">
          {(['calls', 'puts'] as const).map(s => (
            <button
              key={s}
              onClick={() => setSide(s)}
              className={`px-4 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                side === s
                  ? s === 'calls' ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Options table */}
      {chain ? (
        <div className="card p-0 overflow-hidden">
          <div className="px-4 py-2 border-b border-slate-800 flex items-center justify-between">
            <p className="text-xs text-slate-500">
              {chain[side].filter(c => c.inTheMoney).length} ITM · {chain[side].filter(c => !c.inTheMoney).length} OTM
            </p>
            <p className="text-xs text-slate-600">Underlying: ₹{chain[side][0] ? '—' : '—'}</p>
          </div>
          <ChainTable contracts={chain[side]} type={side === 'calls' ? 'call' : 'put'} />
        </div>
      ) : (
        <div className="py-8 text-center text-slate-600 text-sm">Select an expiry to load the chain.</div>
      )}
    </div>
  )
}
