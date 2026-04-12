/**
 * Indian stock symbol resolution for Yahoo Finance.
 *
 * Yahoo Finance uses:
 *   .NS  — National Stock Exchange (primary, used for F&O, FII data)
 *   .BO  — Bombay Stock Exchange (fallback)
 *   ^NSEI, ^BSESN, ^NSEBANK — indices
 *
 * Do NOT use .BSE or .NSE (Alpha Vantage format — YF will return no data).
 */

// ── Index shortcut map ────────────────────────────────────────────────────────

const INDEX_MAP: Record<string, string> = {
  NIFTY:       '^NSEI',
  NIFTY50:     '^NSEI',
  SENSEX:      '^BSESN',
  BSE:         '^BSESN',
  BANKNIFTY:   '^NSEBANK',
  NIFTYBANK:   '^NSEBANK',
  NIFTYMIDCAP: '^NSEMDCP50',
  IT:          '^CNXIT',
}

// ── Legacy suffix aliases (Alpha Vantage → Yahoo Finance) ─────────────────────

const LEGACY_MAP: Record<string, string> = {
  '.BSE': '.BO',
  '.NSE': '.NS',
}

// ── Known delisted / renamed stocks ──────────────────────────────────────────

const DELISTED: Set<string> = new Set(['HDFC.NS', 'HDFC.BO'])  // merged into HDFCBANK.NS Jul 2023

// ── Canonical .NS symbol overrides for common mismatches ─────────────────────
// e.g. user might type "INFY" thinking it's the NSE ticker, but INFY = NYSE ADR

const NS_OVERRIDES: Record<string, string> = {
  INFY:          'INFOSYS.NS',   // INFY is NYSE ADR; NSE ticker is INFOSYS
  'INFY.BSE':    'INFOSYS.NS',
  'INFY.NS':     'INFOSYS.NS',
  HDFC:          'HDFCBANK.NS',  // HDFC delisted, merged into HDFCBANK
  'HDFC.NS':     'HDFCBANK.NS',
  'HDFC.BO':     'HDFCBANK.NS',
  'MM.NS':       'M%26M.NS',    // M&M needs URL encoding
  'M&M.NS':      'M%26M.NS',
}

/**
 * Resolve a user-supplied string to the canonical Yahoo Finance symbol.
 *
 * Resolution pipeline:
 *  1. Exact index shortcut (NIFTY → ^NSEI)
 *  2. Passthrough if already a valid YF-format suffix (.NS / .BO / ^ prefix)
 *  3. Known override corrections (INFY → INFOSYS.NS)
 *  4. Legacy suffix replacement (.BSE → .BO)
 *  5. Default: append .NS (NSE primary)
 */
export function resolveSymbol(input: string): string {
  const upper = input.trim().toUpperCase()

  // 1. Index shortcuts
  if (INDEX_MAP[upper]) return INDEX_MAP[upper]

  // 2. Already a ^ index symbol
  if (upper.startsWith('^')) return upper

  // 3. Known overrides
  if (NS_OVERRIDES[upper]) return NS_OVERRIDES[upper]

  // 4. Already has a valid YF suffix — passthrough
  if (upper.endsWith('.NS') || upper.endsWith('.BO')) {
    // Check for delisted
    if (DELISTED.has(upper)) return NS_OVERRIDES[upper] ?? upper.replace('.BO', '.NS')
    return upper
  }

  // 5. Legacy Alpha Vantage suffix replacement
  for (const [legacySuffix, yfSuffix] of Object.entries(LEGACY_MAP)) {
    if (upper.endsWith(legacySuffix)) {
      const base = upper.slice(0, -legacySuffix.length)
      const resolved = base + yfSuffix
      // Re-run overrides after suffix fix
      if (NS_OVERRIDES[resolved]) return NS_OVERRIDES[resolved]
      return resolved
    }
  }

  // 6. Default: append .NS (NSE primary)
  const withNS = upper + '.NS'
  if (NS_OVERRIDES[withNS]) return NS_OVERRIDES[withNS]
  return withNS
}

/** URL-encode a resolved symbol for use in URL paths (handles M&M, BAJAJ-AUTO etc.) */
export function encodeSymbol(symbol: string): string {
  // Don't double-encode
  if (symbol.includes('%')) return symbol
  return encodeURIComponent(symbol)
}

// ── Curated Indian stock universe (top 30 by market cap, .NS primary) ─────────

export const INDIAN_UNIVERSE: { symbol: string; name: string; sector: string }[] = [
  { symbol: 'RELIANCE.NS',   name: 'Reliance Industries',     sector: 'Energy' },
  { symbol: 'TCS.NS',        name: 'Tata Consultancy Services',sector: 'IT' },
  { symbol: 'HDFCBANK.NS',   name: 'HDFC Bank',               sector: 'Banking' },
  { symbol: 'BHARTIARTL.NS', name: 'Bharti Airtel',            sector: 'Telecom' },
  { symbol: 'ICICIBANK.NS',  name: 'ICICI Bank',               sector: 'Banking' },
  { symbol: 'INFOSYS.NS',    name: 'Infosys',                  sector: 'IT' },
  { symbol: 'SBIN.NS',       name: 'State Bank of India',      sector: 'Banking' },
  { symbol: 'LT.NS',         name: 'Larsen & Toubro',          sector: 'Infrastructure' },
  { symbol: 'ITC.NS',        name: 'ITC Ltd',                  sector: 'FMCG' },
  { symbol: 'HINDUNILVR.NS', name: 'Hindustan Unilever',       sector: 'FMCG' },
  { symbol: 'BAJFINANCE.NS', name: 'Bajaj Finance',            sector: 'NBFC' },
  { symbol: 'KOTAKBANK.NS',  name: 'Kotak Mahindra Bank',      sector: 'Banking' },
  { symbol: 'AXISBANK.NS',   name: 'Axis Bank',                sector: 'Banking' },
  { symbol: 'MARUTI.NS',     name: 'Maruti Suzuki',            sector: 'Auto' },
  { symbol: 'SUNPHARMA.NS',  name: 'Sun Pharma',               sector: 'Pharma' },
  { symbol: 'TATAMOTORS.NS', name: 'Tata Motors',              sector: 'Auto' },
  { symbol: 'WIPRO.NS',      name: 'Wipro',                    sector: 'IT' },
  { symbol: 'NTPC.NS',       name: 'NTPC Ltd',                 sector: 'Power' },
  { symbol: 'POWERGRID.NS',  name: 'Power Grid Corporation',   sector: 'Power' },
  { symbol: 'ADANIENT.NS',   name: 'Adani Enterprises',        sector: 'Conglomerate' },
  { symbol: 'TITAN.NS',      name: 'Titan Company',            sector: 'Consumer' },
  { symbol: 'ASIANPAINT.NS', name: 'Asian Paints',             sector: 'Consumer' },
  { symbol: 'HCLTECH.NS',    name: 'HCL Technologies',         sector: 'IT' },
  { symbol: 'TECHM.NS',      name: 'Tech Mahindra',            sector: 'IT' },
  { symbol: 'ONGC.NS',       name: 'ONGC',                     sector: 'Energy' },
  { symbol: 'COALINDIA.NS',  name: 'Coal India',               sector: 'Mining' },
  { symbol: 'BAJAJFINSV.NS', name: 'Bajaj Finserv',            sector: 'NBFC' },
  { symbol: 'ULTRACEMCO.NS', name: 'UltraTech Cement',         sector: 'Cement' },
  { symbol: 'NESTLEIND.NS',  name: 'Nestlé India',             sector: 'FMCG' },
  { symbol: 'ADANIPORTS.NS', name: 'Adani Ports',              sector: 'Infrastructure' },
]

// ── Indian market indices ─────────────────────────────────────────────────────

export const INDIAN_INDICES = [
  { symbol: '^NSEI',    name: 'Nifty 50',    shortName: 'NIFTY' },
  { symbol: '^BSESN',   name: 'Sensex',       shortName: 'SENSEX' },
  { symbol: '^NSEBANK', name: 'Bank Nifty',   shortName: 'BANKNIFTY' },
  { symbol: '^CNXIT',   name: 'Nifty IT',     shortName: 'NIFTY IT' },
]
