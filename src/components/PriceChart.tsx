import {
  ComposedChart,
  Area,
  Line,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Legend,
} from 'recharts'
import type { ChartPoint } from '../lib/analysis'

interface Props {
  data: ChartPoint[]
  symbol: string
}

function formatDate(dateStr: string) {
  const d = new Date(dateStr)
  return d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })
}

function formatPrice(v: number) {
  return `₹${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// Custom tooltip
function CustomTooltip({ active, payload, label }: {
  active?: boolean
  payload?: { color: string; name: string; value: number }[]
  label?: string
}) {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-slate-800 border border-slate-700 rounded-lg p-3 shadow-xl text-xs">
      <p className="text-slate-400 mb-2 font-medium">{label}</p>
      {payload.map((p) => (
        <div key={p.name} className="flex justify-between gap-4">
          <span style={{ color: p.color }}>{p.name}</span>
          <span className="text-slate-200 mono">
            {p.name === 'Volume'
              ? p.value.toLocaleString('en-IN')
              : formatPrice(p.value)}
          </span>
        </div>
      ))}
    </div>
  )
}

export default function PriceChart({ data, symbol }: Props) {
  // Compute price domain with 2% padding
  const prices = data.flatMap(d => [d.close, d.bbUpper ?? d.close, d.bbLower ?? d.close].filter(Boolean)) as number[]
  const minPrice = Math.min(...prices) * 0.985
  const maxPrice = Math.max(...prices) * 1.015

  const maxVolume = Math.max(...data.map(d => d.volume))

  // Thin data for display (every nth point if too many)
  const display = data.length > 60 ? data.filter((_, i) => i % 2 === 0 || i === data.length - 1) : data

  return (
    <div>
      <div className="flex items-center gap-4 mb-3 text-xs">
        <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 bg-blue-400 inline-block" />Price</span>
        <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 bg-orange-400 inline-block" />EMA 20</span>
        <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 bg-purple-400 inline-block" />EMA 50</span>
        <span className="flex items-center gap-1.5"><span className="w-3 h-1 bg-slate-600/60 inline-block rounded" />BB Bands</span>
      </div>

      {/* Price chart */}
      <ResponsiveContainer width="100%" height={280}>
        <ComposedChart data={display} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={formatDate}
            tick={{ fontSize: 10, fill: '#64748b' }}
            tickLine={false}
            axisLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            domain={[minPrice, maxPrice]}
            tickFormatter={v => `₹${(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`}
            tick={{ fontSize: 10, fill: '#64748b' }}
            tickLine={false}
            axisLine={false}
            width={72}
          />
          <Tooltip content={<CustomTooltip />} />

          {/* BB fill */}
          <Area
            dataKey="bbUpper"
            stroke="none"
            fill="#6366f1"
            fillOpacity={0.04}
            connectNulls
            name="BB Upper"
            legendType="none"
            dot={false}
            activeDot={false}
          />
          <Area
            dataKey="bbLower"
            stroke="none"
            fill="#6366f1"
            fillOpacity={0.06}
            connectNulls
            name="BB Lower"
            legendType="none"
            dot={false}
            activeDot={false}
            baseValue={minPrice}
          />

          {/* BB lines */}
          <Line dataKey="bbUpper" stroke="#6366f1" strokeWidth={1} strokeDasharray="3 3" dot={false} connectNulls name="BB Upper" legendType="none" />
          <Line dataKey="bbLower" stroke="#6366f1" strokeWidth={1} strokeDasharray="3 3" dot={false} connectNulls name="BB Lower" legendType="none" />

          {/* Price */}
          <Area
            dataKey="close"
            stroke="#3b82f6"
            strokeWidth={2}
            fill="#3b82f6"
            fillOpacity={0.08}
            connectNulls
            name="Price"
            dot={false}
          />

          {/* EMAs */}
          <Line dataKey="ema20" stroke="#f97316" strokeWidth={1.5} dot={false} connectNulls name="EMA 20" />
          <Line dataKey="ema50" stroke="#a855f7" strokeWidth={1.5} dot={false} connectNulls name="EMA 50" />
        </ComposedChart>
      </ResponsiveContainer>

      {/* Volume chart */}
      <ResponsiveContainer width="100%" height={70}>
        <ComposedChart data={display} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <XAxis dataKey="date" hide />
          <YAxis
            tickFormatter={v => `${(v / 1_000_000).toFixed(0)}M`}
            tick={{ fontSize: 9, fill: '#475569' }}
            tickLine={false}
            axisLine={false}
            width={72}
            domain={[0, maxVolume * 1.2]}
            tickCount={2}
          />
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null
              return (
                <div className="bg-slate-800 border border-slate-700 rounded p-2 text-xs">
                  <span className="text-slate-400">Vol: </span>
                  <span className="text-slate-200 mono">{payload[0].value?.toLocaleString('en-IN')}</span>
                </div>
              )
            }}
          />
          <Bar
            dataKey="volume"
            fill="#334155"
            name="Volume"
            radius={[1, 1, 0, 0]}
            maxBarSize={8}
          />
        </ComposedChart>
      </ResponsiveContainer>

      <p className="text-right text-slate-600 text-xs mt-1">{symbol} · Daily chart · {display.length} candles</p>
    </div>
  )
}
