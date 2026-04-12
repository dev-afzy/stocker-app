import { TrendingUp, TrendingDown, Target, ShieldAlert, ArrowUpRight } from 'lucide-react'
import type { TrendingStock } from '../lib/analysis'
import SignalBadge from './SignalBadge'

interface Props {
  stock: TrendingStock
  rank: number
  onClick: () => void
}

function fmt(n: number) {
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export default function TrendingCard({ stock, rank, onClick }: Props) {
  const { analysis, name, potentialPct } = stock
  const { currentPrice, indicators, signal, pattern, targetPrice, stopLoss, riskReward } = analysis

  const isUp = potentialPct > 0
  const isPositiveSignal = signal === 'BUY' || signal === 'STRONG_BUY'

  return (
    <div
      className="card p-4 cursor-pointer hover:border-slate-700 hover:bg-slate-800/50 transition-all duration-150 group"
      onClick={onClick}
    >
      {/* Header */}
      <div className="flex items-start justify-between mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-slate-600 text-xs font-bold mono w-5 shrink-0">#{rank}</span>
          <div className="min-w-0">
            <p className="text-slate-100 font-bold text-sm truncate">{name}</p>
            <p className="text-slate-500 text-xs mono truncate">{stock.symbol}</p>
          </div>
        </div>
        <SignalBadge signal={signal} size="sm" />
      </div>

      {/* Price */}
      <div className="flex items-baseline gap-2 mb-3">
        <span className="text-xl font-bold text-slate-100 mono">{fmt(currentPrice)}</span>
        <span className={`flex items-center gap-0.5 text-sm font-semibold ${isUp ? 'text-emerald-400' : 'text-red-400'}`}>
          {isUp ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
          {isUp ? '+' : ''}{potentialPct.toFixed(1)}%
        </span>
      </div>

      {/* Pattern */}
      <div className="mb-3">
        <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 bg-blue-500/10 border border-blue-500/20 rounded text-blue-300 font-medium">
          {pattern}
        </span>
      </div>

      {/* Key indicators */}
      <div className="grid grid-cols-3 gap-2 mb-3">
        <div className="text-center p-1.5 rounded-lg bg-slate-800/70">
          <p className="text-slate-500 text-xs">RSI</p>
          <p className={`text-sm font-bold mono ${indicators.rsi < 35 ? 'text-emerald-400' : indicators.rsi > 65 ? 'text-red-400' : 'text-slate-300'}`}>
            {indicators.rsi.toFixed(0)}
          </p>
        </div>
        <div className="text-center p-1.5 rounded-lg bg-slate-800/70">
          <p className="text-slate-500 text-xs">Vol</p>
          <p className={`text-sm font-bold mono ${indicators.volumeRatio > 1.3 ? 'text-blue-400' : 'text-slate-400'}`}>
            {indicators.volumeRatio.toFixed(1)}x
          </p>
        </div>
        <div className="text-center p-1.5 rounded-lg bg-slate-800/70">
          <p className="text-slate-500 text-xs">R:R</p>
          <p className={`text-sm font-bold mono ${riskReward >= 2 ? 'text-emerald-400' : riskReward >= 1.5 ? 'text-yellow-400' : 'text-slate-400'}`}>
            1:{riskReward}
          </p>
        </div>
      </div>

      {/* Target / SL */}
      <div className="flex gap-2 text-xs">
        <div className="flex items-center gap-1 flex-1 bg-emerald-500/5 border border-emerald-500/15 rounded-lg p-1.5">
          <Target className="w-3 h-3 text-emerald-500 shrink-0" />
          <div>
            <p className="text-slate-500 text-xs leading-none mb-0.5">Target</p>
            <p className="text-emerald-400 font-semibold mono text-xs">{fmt(targetPrice)}</p>
          </div>
        </div>
        <div className="flex items-center gap-1 flex-1 bg-red-500/5 border border-red-500/15 rounded-lg p-1.5">
          <ShieldAlert className="w-3 h-3 text-red-500 shrink-0" />
          <div>
            <p className="text-slate-500 text-xs leading-none mb-0.5">Stop Loss</p>
            <p className="text-red-400 font-semibold mono text-xs">{fmt(stopLoss)}</p>
          </div>
        </div>
      </div>

      {/* Hover prompt */}
      <div className="mt-3 flex items-center gap-1 text-xs text-slate-600 group-hover:text-blue-400 transition-colors">
        <ArrowUpRight className="w-3 h-3" />
        <span>View full analysis</span>
      </div>
    </div>
  )
}
