import type { SignalType } from '../lib/analysis'

interface Props {
  signal: SignalType
  size?: 'sm' | 'md' | 'lg'
}

const CONFIG: Record<SignalType, { label: string; classes: string }> = {
  STRONG_BUY:  { label: 'STRONG BUY',  classes: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40 ring-emerald-500/20' },
  BUY:         { label: 'BUY',         classes: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30' },
  NEUTRAL:     { label: 'NEUTRAL',     classes: 'bg-yellow-500/10 text-yellow-400 border-yellow-500/30' },
  SELL:        { label: 'SELL',        classes: 'bg-red-500/10 text-red-400 border-red-500/30' },
  STRONG_SELL: { label: 'STRONG SELL', classes: 'bg-red-500/20 text-red-400 border-red-500/40 ring-red-500/20' },
}

const SIZES = {
  sm:  'text-xs px-2 py-0.5 font-semibold',
  md:  'text-sm px-3 py-1 font-bold',
  lg:  'text-base px-4 py-1.5 font-bold tracking-wide',
}

export default function SignalBadge({ signal, size = 'md' }: Props) {
  const { label, classes } = CONFIG[signal]
  return (
    <span className={`inline-flex items-center rounded-lg border ring-1 ring-transparent ${classes} ${SIZES[size]}`}>
      {label}
    </span>
  )
}
