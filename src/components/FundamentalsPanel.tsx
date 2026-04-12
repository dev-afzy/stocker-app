import type { CompanyProfile, FinancialData, KeyStatistics } from '../lib/types'

interface Props {
  profile: CompanyProfile | null
  financials: FinancialData | null
  stats: KeyStatistics | null
  loading: boolean
}

function pct(v: number | null) { return v != null ? `${(v * 100).toFixed(2)}%` : '—' }
function num(v: number | null, decimals = 2) { return v != null ? v.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : '—' }
function cr(v: number | null) {
  if (v == null) return '—'
  if (Math.abs(v) >= 1e11) return `₹${(v / 1e11).toFixed(2)}L Cr`
  if (Math.abs(v) >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`
  return `₹${v.toLocaleString('en-IN')}`
}

function Row({ label, value, highlight }: { label: string; value: string; highlight?: 'green' | 'red' }) {
  const vc = highlight === 'green' ? 'text-emerald-400' : highlight === 'red' ? 'text-red-400' : 'text-slate-200'
  return (
    <div className="flex justify-between items-center py-2 border-b border-slate-800 last:border-0">
      <span className="text-xs text-slate-500">{label}</span>
      <span className={`text-xs font-semibold mono ${vc}`}>{value}</span>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">{title}</p>
      {children}
    </div>
  )
}

export default function FundamentalsPanel({ profile, financials, stats, loading }: Props) {
  if (loading) return <div className="flex items-center justify-center py-16 text-slate-500 text-sm">Loading fundamentals…</div>
  if (!profile && !financials && !stats) return <div className="py-16 text-center text-slate-600 text-sm">No fundamental data available for this stock.</div>

  return (
    <div className="space-y-4">
      {/* Company Profile */}
      {profile && (
        <Section title="Company Profile">
          <div className="grid grid-cols-2 gap-x-4">
            <Row label="Sector"     value={profile.sector ?? '—'} />
            <Row label="Industry"   value={profile.industry ?? '—'} />
            <Row label="Country"    value={profile.country ?? '—'} />
            <Row label="Employees"  value={profile.fullTimeEmployees?.toLocaleString('en-IN') ?? '—'} />
            <Row label="Exchange"   value={profile.exchange ?? '—'} />
            <Row label="Currency"   value={profile.currency} />
          </div>
          {profile.longBusinessSummary && (
            <p className="text-xs text-slate-400 mt-3 leading-relaxed line-clamp-4">{profile.longBusinessSummary}</p>
          )}
          {profile.website && (
            <a href={profile.website} target="_blank" rel="noopener noreferrer"
              className="text-xs text-blue-400 hover:text-blue-300 mt-2 inline-block">
              {profile.website.replace(/^https?:\/\//, '')}
            </a>
          )}
        </Section>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Valuation */}
        {stats && (
          <Section title="Valuation">
            <Row label="P/E (Trailing)"      value={num(stats.trailingPE, 1)} />
            <Row label="Sector P/E"          value={num(stats.sectorPe, 1)} />
            <Row label="P/E (Forward)"       value={num(stats.forwardPE, 1)} />
            <Row label="Price / Book"        value={num(stats.priceToBook, 2)} />
            <Row label="EV / Revenue"        value={num(stats.enterpriseToRevenue, 2)} />
            <Row label="EV / EBITDA"         value={num(stats.enterpriseToEbitda, 2)} />
            <Row label="PEG Ratio"           value={num(stats.pegRatio, 2)} />
            <Row label="Beta"                value={num(stats.beta, 2)} />
          </Section>
        )}

        {/* NSE Market Data */}
        {stats && (
          <Section title="Market Data (NSE)">
            <Row label="52W High"            value={stats.weekHigh52 != null ? `₹${num(stats.weekHigh52)}` : '—'} highlight="green" />
            <Row label="52W Low"             value={stats.weekLow52 != null ? `₹${num(stats.weekLow52)}` : '—'} highlight="red" />
            <Row label="VWAP"                value={stats.vwap != null ? `₹${num(stats.vwap)}` : '—'} />
            <Row label="Face Value"          value={stats.faceValue != null ? `₹${stats.faceValue}` : '—'} />
            <Row label="Shares Outstanding"  value={stats.sharesOutstanding ? (stats.sharesOutstanding / 1e7).toFixed(2) + ' Cr' : '—'} />
            <Row label="52W Change"          value={pct(stats.fiftyTwoWeekChange)} highlight={stats.fiftyTwoWeekChange != null && stats.fiftyTwoWeekChange > 0 ? 'green' : 'red'} />
            <Row label="Book Value / Share"  value={stats.bookValue != null ? `₹${num(stats.bookValue)}` : '—'} />
            <Row label="Beta"                value={num(stats.beta, 2)} />
          </Section>
        )}

        {/* Key Stats */}
        {stats && (
          <Section title="Key Statistics">
            <Row label="Float"               value={stats.floatShares ? (stats.floatShares / 1e7).toFixed(2) + ' Cr' : '—'} />
            <Row label="Insider Held"        value={pct(stats.heldPercentInsiders)} />
            <Row label="Institutions Held"   value={pct(stats.heldPercentInstitutions)} />
            <Row label="Short Ratio"         value={num(stats.shortRatio, 1)} />
            <Row label="Short % Float"       value={pct(stats.shortPercentOfFloat)} />
          </Section>
        )}

        {/* Financials */}
        {financials && (
          <Section title="Financials">
            <Row label="Revenue"             value={cr(financials.totalRevenue)} />
            <Row label="Revenue Growth YoY"  value={pct(financials.revenueGrowth)} highlight={financials.revenueGrowth != null && financials.revenueGrowth > 0 ? 'green' : 'red'} />
            <Row label="Gross Margin"        value={pct(financials.grossMargins)} />
            <Row label="Operating Margin"    value={pct(financials.operatingMargins)} />
            <Row label="Profit Margin"       value={pct(financials.profitMargins)} highlight={financials.profitMargins != null && financials.profitMargins > 0 ? 'green' : 'red'} />
            <Row label="EBITDA"              value={cr(financials.ebitda)} />
            <Row label="Free Cash Flow"      value={cr(financials.freeCashflow)} />
            <Row label="Debt / Equity"       value={financials.debtToEquity != null ? num(financials.debtToEquity / 100, 2) : '—'} />
          </Section>
        )}

        {/* Returns */}
        {financials && (
          <Section title="Returns & Liquidity">
            <Row label="Return on Equity"    value={pct(financials.returnOnEquity)} highlight={financials.returnOnEquity != null && financials.returnOnEquity > 0 ? 'green' : 'red'} />
            <Row label="Return on Assets"    value={pct(financials.returnOnAssets)} highlight={financials.returnOnAssets != null && financials.returnOnAssets > 0 ? 'green' : 'red'} />
            <Row label="Current Ratio"       value={num(financials.currentRatio, 2)} />
            <Row label="Quick Ratio"         value={num(financials.quickRatio, 2)} />
            <Row label="Earnings Growth"     value={pct(financials.earningsGrowth)} highlight={financials.earningsGrowth != null && financials.earningsGrowth > 0 ? 'green' : 'red'} />
            <Row label="Total Cash"          value={cr(financials.totalCash)} />
            <Row label="Total Debt"          value={cr(financials.totalDebt)} />
            <Row label="Analyst Count"       value={financials.numberOfAnalystOpinions?.toString() ?? '—'} />
          </Section>
        )}
      </div>
    </div>
  )
}
