import { CheckCircle2, XCircle, MinusCircle, Target, ShieldAlert, Clock, Zap, TrendingUp, Activity } from 'lucide-react'
import type { StockAnalysis } from '../lib/analysis'
import SignalBadge from './SignalBadge'

interface Props {
  analysis: StockAnalysis
  symbol: string
}

function fmt(n: number) {
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function pct(current: number, target: number) {
  return `${((target - current) / current * 100).toFixed(1)}%`
}

function ScoreBar({ score }: { score: number }) {
  // -10 to +10 → 0% to 100%
  const pct = ((score + 10) / 20) * 100
  const color = score >= 5 ? '#10b981' : score >= 2 ? '#22c55e' : score <= -5 ? '#ef4444' : score <= -2 ? '#f87171' : '#eab308'
  return (
    <div className="mt-3">
      <div className="flex justify-between text-xs text-slate-500 mb-1">
        <span>Bearish</span>
        <span>Score: <span className="text-slate-300 font-semibold mono">{score > 0 ? '+' : ''}{score.toFixed(1)}</span> / 10</span>
        <span>Bullish</span>
      </div>
      <div className="h-2.5 bg-slate-800 rounded-full overflow-hidden relative">
        {/* Center marker */}
        <div className="absolute top-0 left-1/2 w-px h-full bg-slate-600 z-10" />
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${Math.abs(score) / 10 * 50}%`,
            marginLeft: score > 0 ? '50%' : `${50 - Math.abs(score) / 10 * 50}%`,
            backgroundColor: color,
          }}
        />
      </div>
    </div>
  )
}

function ReasonIcon({ signal }: { signal: 'bullish' | 'bearish' | 'neutral' }) {
  if (signal === 'bullish') return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
  if (signal === 'bearish') return <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
  return <MinusCircle className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
}

function WeightDot({ weight }: { weight: 'high' | 'medium' | 'low' }) {
  const color = weight === 'high' ? 'bg-slate-400' : weight === 'medium' ? 'bg-slate-600' : 'bg-slate-700'
  return (
    <span className="flex gap-0.5 items-center">
      {['high', 'medium', 'low'].map((w, i) => (
        <span key={i} className={`w-1.5 h-1.5 rounded-full ${
          i <= ['low', 'medium', 'high'].indexOf(weight) ? color : 'bg-slate-800'
        }`} />
      ))}
    </span>
  )
}

export default function AnalysisPanel({ analysis, symbol }: Props) {
  const { signal, score, confidence, reasons, pattern, patternDescription, isRightTimeToBuy, timingNote, targetPrice, stopLoss, riskReward, currentPrice, indicators } = analysis

  const bullish = reasons.filter(r => r.signal === 'bullish')
  const bearish = reasons.filter(r => r.signal === 'bearish')
  const neutral = reasons.filter(r => r.signal === 'neutral')

  return (
    <div className="space-y-4">

      {/* Signal header */}
      <div className="card p-4">
        <div className="flex items-start justify-between mb-1">
          <div>
            <p className="label mb-1">Overall Signal</p>
            <SignalBadge signal={signal} size="lg" />
          </div>
          <div className="text-right">
            <p className="label mb-1">Confidence</p>
            <p className="text-2xl font-bold mono text-slate-100">{confidence}%</p>
          </div>
        </div>
        <ScoreBar score={score} />
      </div>

      {/* Buy/Sell Reasons */}
      <div className="card p-4">
        <p className="label mb-3 flex items-center gap-1.5">
          <Activity className="w-3.5 h-3.5" /> Signal Breakdown
        </p>

        {bullish.length > 0 && (
          <div className="mb-3">
            <p className="text-xs text-emerald-500 font-semibold mb-2 uppercase tracking-wider">Why Buy</p>
            <div className="space-y-2">
              {bullish.map((r, i) => (
                <div key={i} className="flex gap-2 p-2 rounded-lg bg-emerald-500/5 border border-emerald-500/10">
                  <ReasonIcon signal={r.signal} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-emerald-400">{r.indicator}</span>
                      <WeightDot weight={r.weight} />
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">{r.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {bearish.length > 0 && (
          <div className="mb-3">
            <p className="text-xs text-red-500 font-semibold mb-2 uppercase tracking-wider">Why Sell / Risk</p>
            <div className="space-y-2">
              {bearish.map((r, i) => (
                <div key={i} className="flex gap-2 p-2 rounded-lg bg-red-500/5 border border-red-500/10">
                  <ReasonIcon signal={r.signal} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-red-400">{r.indicator}</span>
                      <WeightDot weight={r.weight} />
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">{r.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {neutral.length > 0 && (
          <div>
            <p className="text-xs text-yellow-500/80 font-semibold mb-2 uppercase tracking-wider">Neutral</p>
            <div className="space-y-2">
              {neutral.map((r, i) => (
                <div key={i} className="flex gap-2 p-2 rounded-lg bg-yellow-500/5 border border-yellow-500/10">
                  <ReasonIcon signal={r.signal} />
                  <div className="flex-1 min-w-0">
                    <span className="text-xs font-semibold text-yellow-400">{r.indicator}</span>
                    <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">{r.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Pattern */}
      <div className="card p-4">
        <p className="label mb-2 flex items-center gap-1.5"><TrendingUp className="w-3.5 h-3.5" /> Chart Pattern</p>
        <div className="flex items-center gap-2 mb-2">
          <span className="px-2.5 py-1 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-300 text-sm font-semibold">
            {pattern}
          </span>
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">{patternDescription}</p>
      </div>

      {/* Timing */}
      <div className={`card p-4 border ${isRightTimeToBuy ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-slate-800'}`}>
        <p className="label mb-2 flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" /> Right Time to Buy?</p>
        <div className="flex items-center gap-2 mb-2">
          {isRightTimeToBuy
            ? <span className="text-emerald-400 font-bold flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> Yes, conditions are favourable</span>
            : <span className="text-slate-400 font-semibold flex items-center gap-1.5"><XCircle className="w-4 h-4 text-red-400" /> Not yet — wait for better setup</span>
          }
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">{timingNote}</p>
      </div>

      {/* Target & SL */}
      <div className="card p-4">
        <p className="label mb-3 flex items-center gap-1.5"><Zap className="w-3.5 h-3.5" /> Trade Levels</p>
        <div className="grid grid-cols-3 gap-3">
          <div className="text-center p-3 rounded-lg bg-emerald-500/5 border border-emerald-500/15">
            <div className="flex items-center justify-center gap-1 mb-1">
              <Target className="w-3.5 h-3.5 text-emerald-400" />
              <span className="label text-emerald-500/80">Target</span>
            </div>
            <p className="text-base font-bold text-emerald-400 mono">{fmt(targetPrice)}</p>
            <p className="text-xs text-emerald-600 mt-0.5">+{pct(currentPrice, targetPrice)}</p>
          </div>

          <div className="text-center p-3 rounded-lg bg-slate-800/60 border border-slate-700">
            <div className="flex items-center justify-center gap-1 mb-1">
              <span className="label">Current</span>
            </div>
            <p className="text-base font-bold text-slate-200 mono">{fmt(currentPrice)}</p>
            <p className="text-xs text-slate-500 mt-0.5">Market price</p>
          </div>

          <div className="text-center p-3 rounded-lg bg-red-500/5 border border-red-500/15">
            <div className="flex items-center justify-center gap-1 mb-1">
              <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
              <span className="label text-red-500/80">Stop Loss</span>
            </div>
            <p className="text-base font-bold text-red-400 mono">{fmt(stopLoss)}</p>
            <p className="text-xs text-red-600 mt-0.5">{pct(currentPrice, stopLoss)}</p>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between text-sm">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 text-xs">Risk : Reward</span>
            <span className={`font-bold mono ${riskReward >= 2 ? 'text-emerald-400' : riskReward >= 1 ? 'text-yellow-400' : 'text-red-400'}`}>
              1 : {riskReward}
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span>Support: <span className="text-slate-400 mono">{fmt(analysis.support)}</span></span>
            <span>Resist: <span className="text-slate-400 mono">{fmt(analysis.resistance)}</span></span>
          </div>
        </div>
      </div>

      {/* Technical indicators snapshot */}
      <div className="card p-4">
        <p className="label mb-3">Indicator Snapshot</p>
        <div className="grid grid-cols-2 gap-2">
          {[
            { label: 'RSI (14)', value: indicators.rsi.toFixed(1), color: indicators.rsi < 35 ? 'text-emerald-400' : indicators.rsi > 65 ? 'text-red-400' : 'text-slate-300' },
            { label: 'MACD Hist', value: indicators.macdHistogram.toFixed(4), color: indicators.macdHistogram > 0 ? 'text-emerald-400' : 'text-red-400' },
            { label: 'EMA 20', value: fmt(indicators.ema20), color: 'text-orange-400' },
            { label: 'EMA 50', value: fmt(indicators.ema50), color: 'text-purple-400' },
            { label: 'BB Upper', value: fmt(indicators.bbUpper), color: 'text-slate-400' },
            { label: 'BB Lower', value: fmt(indicators.bbLower), color: 'text-slate-400' },
            { label: 'ATR (14)', value: fmt(indicators.atr), color: 'text-slate-400' },
            { label: 'Vol Ratio', value: `${indicators.volumeRatio.toFixed(2)}x`, color: indicators.volumeRatio > 1.3 ? 'text-blue-400' : 'text-slate-400' },
          ].map(item => (
            <div key={item.label} className="flex justify-between items-center py-1.5 border-b border-slate-800/80 last:border-0">
              <span className="text-xs text-slate-500">{item.label}</span>
              <span className={`text-xs font-semibold mono ${item.color}`}>{item.value}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
