# Indian Stock Market — API Integration Reference Guide

> Scope: Production TypeScript API layer targeting NSE and BSE equities via Yahoo Finance (`yfinance` / `yahoo-finance2`) and Alpha Vantage as a fallback. Every section maps directly to an implementation concern.

---

## 1. Symbol Format Differences

### 1.1 Yahoo Finance Suffix Convention

Yahoo Finance is the de-facto free data source for Indian equities. It uses a suffix appended to the exchange ticker to disambiguate exchange and country.

| Suffix | Exchange | Example | Notes |
|--------|----------|---------|-------|
| `.NS`  | NSE (National Stock Exchange) | `RELIANCE.NS` | Primary source for most Indian stocks |
| `.BO`  | BSE (Bombay Stock Exchange)   | `RELIANCE.BO` | Fallback; prices denominated in INR |

**Critical distinction:**
- The ticker root is the NSE trading symbol, not necessarily the company name shorthand. `HDFCBANK.NS` is correct; `HDFC.NS` resolves to a different entity (HDFC Ltd — mortgage company, now merged).
- BSE tickers sometimes differ from NSE tickers. Example: L&T is `LT.NS` on NSE but `500510.BO` on BSE (BSE uses numeric scrip codes, not names, as its primary identifier). When using `.BO`, numeric scrip codes are more reliable than name-based tickers.

### 1.2 Alpha Vantage Suffix Convention

Alpha Vantage uses a different suffix scheme for Indian stocks:

| Suffix | Exchange |
|--------|----------|
| `.BSE` | BSE      |
| `.NSE` | NSE (limited coverage vs `.BSE`) |

The current stocker-app codebase uses `.BSE` throughout (e.g., `RELIANCE.BSE`). Alpha Vantage's Indian coverage is **significantly better on the `.BSE` feed** than `.NSE`, which is counterintuitive given that NSE has higher liquidity. This is a known limitation.

### 1.3 Index Symbols

| Index | Yahoo Finance | Alpha Vantage | Notes |
|-------|--------------|---------------|-------|
| Nifty 50 | `^NSEI` | Not supported as direct quote | NSE's benchmark 50-stock index |
| Sensex | `^BSESN` | Not supported | BSE's 30-stock benchmark |
| Nifty Bank | `^NSEBANK` | Not supported | Banking sector index |
| Nifty IT | `^CNXIT` | Not supported | IT sector index |
| Nifty Midcap 100 | `^NSMIDCP100` | Not supported | Midcap benchmark |
| India VIX | `^INDIAVIX` | Not supported | Implied volatility index |

**TypeScript implementation note:** Index symbols with `^` must be URI-encoded as `%5ENSEI` in query strings. The `^` prefix also means these symbols will never match the `.NS`/`.BO` resolution strategy — handle them as a special case before the resolution pipeline.

```typescript
function isIndexSymbol(symbol: string): boolean {
  return symbol.startsWith('^')
}
```

### 1.4 Why Alpha Vantage Uses `.BSE` Over `.NSE`

Historical reason: Alpha Vantage licensed BSE data feed first. For production use, if you need NSE-specific data (circuit limits, delivery percentage), use the NSE direct API or a dedicated provider. For OHLCV alone, `.BSE` and `.NS` prices are effectively identical for dual-listed stocks (NSE and BSE have near-identical prices due to arbitrage).

---

## 2. Symbol Resolution Strategy

### 2.1 The Problem

Users type company names or partial tickers. The input could be:
- A full NSE ticker: `RELIANCE`
- A company name fragment: `reliance`, `Reliance Industries`
- An already-suffixed symbol: `RELIANCE.NS`, `RELIANCE.BSE`
- A BSE scrip code: `500325`
- An index: `NIFTY`, `SENSEX`

### 2.2 Resolution Pipeline (TypeScript Pseudocode)

```typescript
async function resolveToSymbol(input: string): Promise<ResolvedSymbol> {
  const normalized = input.trim().toUpperCase()

  // Step 1: Index shortcuts
  const INDEX_MAP: Record<string, string> = {
    'NIFTY': '^NSEI',
    'NIFTY50': '^NSEI',
    'SENSEX': '^BSESN',
    'BANKNIFTY': '^NSEBANK',
    'INDIAVIX': '^INDIAVIX',
  }
  if (INDEX_MAP[normalized]) {
    return { symbol: INDEX_MAP[normalized], exchange: 'INDEX', source: 'hardcoded' }
  }

  // Step 2: Already has valid suffix — pass through
  if (/\.(NS|BO|BSE|NSE)$/.test(normalized)) {
    return { symbol: normalized, exchange: detectExchange(normalized), source: 'passthrough' }
  }

  // Step 3: Try .NS first (NSE primary)
  const nsSymbol = `${normalized}.NS`
  if (await symbolExists(nsSymbol)) {
    return { symbol: nsSymbol, exchange: 'NSE', source: 'ns_primary' }
  }

  // Step 4: Fallback to .BO
  const boSymbol = `${normalized}.BO`
  if (await symbolExists(boSymbol)) {
    return { symbol: boSymbol, exchange: 'BSE', source: 'bo_fallback' }
  }

  // Step 5: Search API (Alpha Vantage SYMBOL_SEARCH or Yahoo Finance search)
  const searchResults = await searchSymbolAPI(normalized)
  const indianResult = searchResults.find(r =>
    r.region === 'India' || r.symbol.endsWith('.NS') || r.symbol.endsWith('.BO')
  )
  if (indianResult) {
    return { symbol: indianResult.symbol, exchange: 'SEARCH', source: 'api_search' }
  }

  throw new SymbolNotFoundError(normalized)
}
```

### 2.3 NSE-First Rationale

Always prefer `.NS` over `.BO` for the following reasons:
1. NSE has ~3x the daily traded volume of BSE for most large-cap stocks.
2. NSE prices are the reference price for F&O (futures and options) settlement.
3. Circuit limit notifications, bulk deal data, and FII/DII data are published by NSE.
4. Yahoo Finance's `.NS` feed is more frequently updated intraday than `.BO`.

### 2.4 Alpha Vantage Specifics (Current Codebase)

The current stocker-app uses Alpha Vantage exclusively. In that context:
- Use `.BSE` as the primary suffix (not `.NSE`) — Alpha Vantage coverage is better on BSE feed.
- The `SYMBOL_SEARCH` endpoint returns `region: "India/Bombay"` for BSE-listed results — filter on this.
- When a `.BSE` symbol returns no data, try the bare ticker (some Alpha Vantage symbols lack exchange suffix).

```typescript
// Current codebase error message correction:
// api.ts line 69 says "Try using .BSE or .NSE suffix"
// Should say "Try using .BSE suffix" — .NSE has poor AV coverage
```

---

## 3. Data Quality

### 3.1 Historical Depth

| Provider | Max History | Daily Bars | Intraday |
|----------|-------------|-----------|----------|
| Yahoo Finance (`.NS`/`.BO`) | 1990s for Sensex components | Yes, adjusted | 1m–1h, 7–60 days back |
| Alpha Vantage (free) | 20+ years (`outputsize=full`) | Yes, adjusted | 1m–60m, limited |
| Alpha Vantage (premium) | Same depth, higher rate limits | Yes | Yes |
| NSE Direct API | ~2003 (NSEINDIA.COM) | Yes | Intraday only same session |

**Practical depth for technical analysis:**
- 200-day EMA requires 200+ daily bars — both providers cover this.
- Weekly charts going back 5 years require ~260 bars — both providers cover this.
- The current app's `outputsize: 'compact'` returns only 100 bars — sufficient for 20/50 EMA but marginal for 200 EMA. `outputsize: 'full'` is needed for reliable 200 EMA.

### 3.2 Data Delay

| Provider / Plan | Delay |
|----------------|-------|
| Yahoo Finance (free, yfinance) | ~15 minutes during market hours |
| Alpha Vantage free | ~15–20 minutes |
| Alpha Vantage premium | Real-time |
| NSE direct (nseindia.com) | Real-time (but no official API — scraping only) |
| Zerodha Kite Connect | Real-time (requires broker account) |

**NSE/BSE market hours:** Monday–Friday, 09:15–15:30 IST (UTC+5:30). Pre-open session: 09:00–09:15. Do not present 15-minute-delayed data as "live" to users — label it "Delayed 15 min" or use `latestDay` timestamp.

### 3.3 Currency

All Indian equity prices are denominated in **INR (Indian Rupee, ₹)**. Neither Yahoo Finance `.NS`/`.BO` nor Alpha Vantage `.BSE` require currency conversion. The current codebase correctly uses `₹` formatting:

```typescript
// SearchPage.tsx line 18 — correct
return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
```

**Gotcha:** Yahoo Finance occasionally returns USD prices for Indian ADRs (e.g., `INFY` on NYSE vs `INFY.NS` on NSE). Always check the `currency` field from the API response. The `.NS` suffix guarantees INR.

### 3.4 Corporate Actions and Adjusted Prices

Indian companies regularly execute:
- **Stock splits** (e.g., Wipro 1:5 split in 2004, MRF has never split)
- **Bonus shares** (e.g., Tata Motors 1:1 bonus)
- **Rights issues**
- **Dividends** (relevant for total return calculations)
- **Demergers** (e.g., Reliance Jio, HDFC merger with HDFC Bank in 2023)

**Adjusted vs unadjusted close:**
- Yahoo Finance returns `adjClose` (split and dividend adjusted) alongside `close` (unadjusted).
- Alpha Vantage `TIME_SERIES_DAILY_ADJUSTED` function provides `adjusted close`, `dividend amount`, and `split coefficient`.
- The current app uses `TIME_SERIES_DAILY` (unadjusted) — this will cause **incorrect EMA/RSI values** for stocks with recent splits or bonuses. For example, Infosys executed a 1:1 bonus in June 2018; unadjusted charts show a price cliff.

**Production recommendation:** Switch to `TIME_SERIES_DAILY_ADJUSTED` and use the `adjusted close` column for all technical indicator calculations. Display the unadjusted price as the "current price" for user-facing output.

**HDFC Bank merger note (July 2023):** HDFC Ltd merged into HDFC Bank. Historical data for `HDFCBANK.NS` pre-July 2023 reflects the pre-merger entity. Comparisons spanning this date require careful handling. The current universe uses `HDFCBANK.BSE` which is correct post-merger; pre-merger history is discontinuous.

---

## 4. Indian-Specific Fields

These fields are not available from Yahoo Finance free tier or Alpha Vantage. They require specialized data providers (NSE direct, Trendlyne, Screener.in, or broker APIs like Zerodha/Upstox).

### 4.1 Circuit Limits (Price Bands)

NSE and BSE impose daily price movement limits to prevent runaway volatility. When a stock hits its circuit limit, trading is halted.

| Band Type | Movement Limit | Applicability |
|-----------|---------------|---------------|
| 2% circuit | ±2% from prev close | SME stocks, illiquid mid/small caps |
| 5% circuit | ±5% | Specified by exchange based on volatility |
| 10% circuit | ±10% | Most F&O stocks (relaxed band) |
| 20% circuit | ±20% | Most non-F&O mid/small caps |
| No limit | Unlimited | Nifty 50 stocks (index-level circuit breakers apply instead) |

**Index-level circuit breakers (market-wide halts):**
- 10% drop in Nifty 50 → 45-minute trading halt
- 15% drop → 1 hour 45 minute halt (or rest of day if after 2:00 PM)
- 20% drop → rest of day halt

**TypeScript interface for circuit data:**
```typescript
interface CircuitInfo {
  upperCircuit: number   // absolute price
  lowerCircuit: number   // absolute price
  bandPercent: 2 | 5 | 10 | 20 | null  // null = no limit (F&O stocks)
  isCircuitBreach: boolean
  haltReason?: string
}
```

**Data source:** NSE publishes circuit breaker lists daily at `https://www.nseindia.com/market-data/securities-available-for-trading`. No official JSON API — requires parsing.

### 4.2 FII / DII Participation Data

Foreign Institutional Investors (FII) and Domestic Institutional Investors (DII) are major market movers. NSE publishes daily FII/DII buy-sell data.

| Field | Description |
|-------|-------------|
| `fiiNetPurchase` | FII net buy/sell in INR crores (1 crore = 10 million) |
| `diiNetPurchase` | DII net buy/sell in INR crores |
| `fiiCashBuy` | FII gross buy (cash segment) |
| `fiiCashSell` | FII gross sell (cash segment) |
| `fiiNetFutures` | FII net in F&O futures |
| `fiiNetOptions` | FII net in F&O options |

**Data source:** NSE publishes at `https://www.nseindia.com/market-data/fii-dii-activity`. Available as CSV download. SEBI also publishes at `https://www.sebi.gov.in/sebiweb/other/OtherAction.do?doFIIDII=yes`.

**Unit note:** Indian financial data is always expressed in **crores (₹Cr)** for large numbers, not millions or billions. 1 lakh = 100,000. 1 crore = 10,000,000. 100 crore = 1 billion.

```typescript
// Formatting utility for Indian financial numbers
function formatIndianLargeNumber(value: number): string {
  if (Math.abs(value) >= 1e7) return `₹${(value / 1e7).toFixed(2)} Cr`
  if (Math.abs(value) >= 1e5) return `₹${(value / 1e5).toFixed(2)} L`
  return `₹${value.toLocaleString('en-IN')}`
}
```

### 4.3 Promoter Holding

Promoter holding percentage is a critical signal for Indian stocks. Unlike US markets (where "insiders" own small percentages), Indian promoters (founding families, parent companies) often own 40–75% of shares.

| Threshold | Interpretation |
|-----------|---------------|
| > 75% | Minimum public float regulatory limit — promoter cannot hold more |
| 50–75% | Typical for established Indian business groups (Tata, Ambani, Birla) |
| < 30% | Low promoter conviction or significant dilution history |
| Pledged shares > 30% of promoter holding | High risk signal — forced selling risk |

**Data source:** BSE/NSE shareholding pattern filings (quarterly). Available via BSE XML API, Screener.in, Trendlyne.

**TypeScript interface:**
```typescript
interface ShareholdingPattern {
  asOfDate: string          // "YYYY-MM-DD" (quarterly)
  promoterHolding: number   // percentage, e.g. 50.26
  promoterPledged: number   // percentage of promoter shares that are pledged
  fiiFolioHolding: number   // FII/FPI % of total shares
  diiHolding: number        // DII % (MFs, insurance, etc.)
  publicHolding: number     // retail + HNI %
}
```

### 4.4 Delivery Percentage

Delivery percentage = (shares delivered / total traded volume) × 100. High delivery percentage indicates genuine buying interest vs speculative intraday trading.

| Delivery % | Interpretation |
|-----------|---------------|
| > 60% | Strong genuine accumulation |
| 40–60% | Normal institutional activity |
| 20–40% | Moderate speculative component |
| < 20% | Predominantly intraday/speculative; treat volume spike with caution |

**Data source:** NSE publishes daily delivery data per symbol. Available at `https://www.nseindia.com/market-data/securities-in-news` and via the BHAV copy (daily closing data ZIP file).

**Important for the current app:** The `volumeRatio > 1.5 → institutional buying` heuristic in `analysis.ts` lines 316–317 is unreliable without delivery percentage. A 3x volume spike with 15% delivery is speculative, not institutional.

---

## 5. Edge Cases

### 5.1 Company Name Changes and Ticker Changes

Indian companies change names and tickers more frequently than US companies (rebranding, group restructuring).

| Old Name / Ticker | New Name / Ticker | Year | Notes |
|-------------------|-------------------|------|-------|
| HDFC Ltd | Merged into HDFCBANK | 2023 | Ticker `HDFC.NS` delisted |
| Vodafone Idea (IDEA) | Still IDEA.NS | Ongoing | Retained ticker despite rebranding |
| Bajaj Finserv | Split into BAJAJFINSV, BAJFINANCE | 2010 | Both now separate entities |
| Tata Steel (TISCO) | TATASTEEL | 2005 | Ticker changed |
| JSW Steel (JSWSTL) | JSWSTEEL | Changed | |
| Motherson Sumi (MOTHERSUMI) | Samvardhana Motherson (MOTHERSON) | 2022 | Complete rebrand |
| ZEEL | Zee Entertainment (ZEEL) | Retained but corporate drama | |

**Implementation recommendation:** Maintain a static alias map for common old→new ticker redirects. When a symbol returns `404/no data`, check the alias map before returning an error.

```typescript
const TICKER_ALIASES: Record<string, string> = {
  'HDFC': 'HDFCBANK',           // post-merger redirect
  'MOTHERSUMI': 'MOTHERSON',
  'TISCO': 'TATASTEEL',
  'JSWSTL': 'JSWSTEEL',
}
```

### 5.2 SME (Small and Medium Enterprise) Stocks

NSE SME (NSE Emerge) and BSE SME are separate platforms with stricter circuit limits and lower liquidity.

- **Yahoo Finance:** SME stocks often unavailable or have very sparse data.
- **Alpha Vantage:** SME coverage is essentially absent.
- **Identification:** SME tickers on Yahoo Finance end in `.NS` same as mainboard, but the company name in search results will include "SME" or the market cap will be < ₹50 Cr.
- **Risk:** SME stocks frequently hit 5% or 2% circuit limits. Do not run standard technical analysis on them — insufficient liquidity makes indicators meaningless.

**Recommended handling:**
```typescript
function isSMEStock(marketCap: number): boolean {
  return marketCap < 500_000_000  // < ₹50 Cr market cap
}
// If SME: skip analysis, show "Insufficient liquidity for technical analysis"
```

### 5.3 ETFs (Exchange Traded Funds)

Indian ETFs trade on NSE and BSE with `.NS`/`.BO` suffixes. They behave differently from equities:

| ETF Category | Examples | Ticker Pattern |
|-------------|---------|----------------|
| Index ETFs | Nifty BeES, Nippon ETF | `NIFTYBEES.NS`, `JUNIORBEES.NS` |
| Gold ETFs | SBI Gold ETF, HDFC Gold | `SBIGETS.NS`, `HDFCGOLD.NS` |
| Debt ETFs | Bharat Bond ETF | `EBBETF0423.NS` |
| International | Motilal Nasdaq 100 | `MON100.NS` |
| PSU Bank ETFs | SBI ETF PSU Bank | `PSUBNKBEES.NS` |

**Technical analysis on ETFs:** Standard RSI/MACD/EMA analysis is valid for index ETFs (NiftyBEES behaves like Nifty 50). Gold ETFs correlate with global gold prices and USD/INR — momentum indicators have different baseline assumptions.

**Identification:** If `type === 'ETF'` in Alpha Vantage SYMBOL_SEARCH response, or if Yahoo Finance `quoteType === 'ETF'`, skip circuit-limit and promoter-holding logic.

### 5.4 REITs and InvITs

India has a growing REIT (Real Estate Investment Trust) and InvIT (Infrastructure Investment Trust) market.

| Instrument | Examples | NSE Ticker |
|-----------|---------|------------|
| Office REIT | Embassy Office Parks | `EMBASSY.NS` |
| Retail REIT | Nexus Select Trust | `NEXUSSELECT.NS` |
| Highway InvIT | IRB InvIT Fund | `IRBINVIT.NS` |
| Power InvIT | IndiGrid | `INDIGRID.NS` |

**Key differences from equities:**
- REITs must distribute 90% of income as dividends — yield matters more than capital gain.
- Lot size is different (REITs trade in units, not shares).
- Price movements are driven by interest rate changes, cap rates, not traditional equity momentum.
- **Circuit limits apply the same as equities.**
- Do not use EMA crossover or RSI for buy/sell signals on REITs — they are income instruments.

**TypeScript guard:**
```typescript
function isREITorInvIT(name: string): boolean {
  return /REIT|InvIT|INVIT/i.test(name)
}
```

### 5.5 Suspended and Delisted Stocks

NSE and BSE regularly suspend trading for regulatory breaches, merger completion, or insolvency.

- Yahoo Finance returns empty `[]` for suspended stocks.
- Alpha Vantage returns `{"Error Message": "Invalid API call..."}`.
- Both look identical to "symbol not found" — no distinction between "never existed" and "was delisted."

**Recommendation:** Maintain a list of recently delisted NSE tickers. Check `https://www.nseindia.com/market-data/securities-available-for-trading` monthly.

---

## 6. Reference Table: 30 Popular NSE Stocks

Correct `.NS` symbols verified as of 2026. All are mainboard NSE-listed large-cap or prominent mid-cap stocks.

| # | NSE Symbol (`.NS`) | Company Name | Sector | Market Cap Tier |
|---|-------------------|-------------|--------|----------------|
| 1 | `RELIANCE.NS` | Reliance Industries Ltd | Energy / Conglomerate | Mega Cap (>₹15L Cr) |
| 2 | `TCS.NS` | Tata Consultancy Services | IT Services | Mega Cap |
| 3 | `HDFCBANK.NS` | HDFC Bank Ltd (post-merger) | Private Banking | Mega Cap |
| 4 | `BHARTIARTL.NS` | Bharti Airtel Ltd | Telecom | Large Cap |
| 5 | `ICICIBANK.NS` | ICICI Bank Ltd | Private Banking | Large Cap |
| 6 | `INFOSYS.NS` | Infosys Ltd | IT Services | Large Cap |
| 7 | `SBIN.NS` | State Bank of India | PSU Banking | Large Cap |
| 8 | `LT.NS` | Larsen & Toubro Ltd | Capital Goods / Infra | Large Cap |
| 9 | `ITC.NS` | ITC Ltd | FMCG / Conglomerate | Large Cap |
| 10 | `KOTAKBANK.NS` | Kotak Mahindra Bank Ltd | Private Banking | Large Cap |
| 11 | `AXISBANK.NS` | Axis Bank Ltd | Private Banking | Large Cap |
| 12 | `MARUTI.NS` | Maruti Suzuki India Ltd | Auto (Passenger Vehicles) | Large Cap |
| 13 | `TATAMOTORS.NS` | Tata Motors Ltd | Auto (CV + Jaguar Land Rover) | Large Cap |
| 14 | `WIPRO.NS` | Wipro Ltd | IT Services | Large Cap |
| 15 | `NTPC.NS` | NTPC Ltd | PSU Power Generation | Large Cap |
| 16 | `POWERGRID.NS` | Power Grid Corporation | PSU Power Transmission | Large Cap |
| 17 | `HCLTECH.NS` | HCL Technologies Ltd | IT Services | Large Cap |
| 18 | `ASIANPAINT.NS` | Asian Paints Ltd | Paints / Chemicals | Large Cap |
| 19 | `BAJFINANCE.NS` | Bajaj Finance Ltd | NBFC | Large Cap |
| 20 | `BAJAJFINSV.NS` | Bajaj Finserv Ltd | Financial Holding | Large Cap |
| 21 | `TITAN.NS` | Titan Company Ltd | Jewellery / Watches | Large Cap |
| 22 | `ULTRACEMCO.NS` | UltraTech Cement Ltd | Cement | Large Cap |
| 23 | `NESTLEIND.NS` | Nestle India Ltd | FMCG | Large Cap |
| 24 | `SUNPHARMA.NS` | Sun Pharmaceutical Industries | Pharma | Large Cap |
| 25 | `DRREDDY.NS` | Dr Reddy's Laboratories | Pharma | Large Cap |
| 26 | `ONGC.NS` | Oil and Natural Gas Corporation | PSU Energy | Large Cap |
| 27 | `HINDUNILVR.NS` | Hindustan Unilever Ltd | FMCG | Large Cap |
| 28 | `TATASTEEL.NS` | Tata Steel Ltd | Metals & Mining | Large Cap |
| 29 | `JSWSTEEL.NS` | JSW Steel Ltd | Metals & Mining | Large Cap |
| 30 | `ADANIENT.NS` | Adani Enterprises Ltd | Conglomerate / Infra | Large Cap |

**Notes on common mistakes in this table:**
- `INFY.NS` is the correct ticker for Infosys on **NYSE ADR** — the NSE ticker is `INFOSYS.NS`.
- `HDFC.NS` was the ticker for HDFC Ltd (mortgage company) — **delisted July 2023** after merger into `HDFCBANK.NS`. Do not use `HDFC.NS`.
- `BAJAJ-AUTO.NS` is the correct Yahoo Finance ticker for Bajaj Auto (hyphenated) — not `BAJAJAUTO.NS`.
- `M&M.NS` is the correct Yahoo Finance ticker for Mahindra & Mahindra (ampersand included) — handle URL encoding.
- `ADANIPORTS.NS` is Adani Ports, separate from `ADANIENT.NS` (Adani Enterprises).

---

## 7. Implementation Recommendations for the Current Codebase

### 7.1 Symbol Universe Update

The current `STOCK_UNIVERSE` in `TrendingPage.tsx` uses `.BSE` suffixes with Alpha Vantage. The hint chips in `SearchPage.tsx` also use `.BSE`. If migrating to Yahoo Finance, replace all `.BSE` with `.NS`:

```typescript
// Before (Alpha Vantage)
{ symbol: 'RELIANCE.BSE', name: 'Reliance Industries' }

// After (Yahoo Finance / yfinance)
{ symbol: 'RELIANCE.NS', name: 'Reliance Industries' }
```

### 7.2 Adjusted Close for Indicators

In `api.ts`, switch to adjusted close for technical calculations:
- Alpha Vantage: use `TIME_SERIES_DAILY_ADJUSTED`, field `5. adjusted close`
- Yahoo Finance: use `adjClose` field

Keep unadjusted `close` for displaying current price to users.

### 7.3 Error Message Corrections

`api.ts` line 69 currently says:
```
"Try using .BSE or .NSE suffix."
```
Correct to:
```
"Try using .BSE suffix (e.g. RELIANCE.BSE) for Alpha Vantage."
```
or, if migrating to Yahoo Finance:
```
"Try using .NS suffix (e.g. RELIANCE.NS) or .BO as fallback."
```

### 7.4 Volume Analysis Improvement

`analysis.ts` lines 315–320 flag `volumeRatio > 1.5` on an up-day as "institutional buying." For Indian stocks this is misleading without delivery percentage. Add a note in the description:

```typescript
description: `${(volumeRatio).toFixed(1)}x average volume on up-day — potential accumulation (verify delivery % on NSE for confirmation).`
```

### 7.5 Rate Limit Reality Check

Alpha Vantage free tier: **25 requests/day**. The `STOCK_UNIVERSE` has 15 stocks × 1 history call each = 15 requests just for trending analysis. Add 1 quote + 1 history per search = 2 more. That leaves only 8 requests/day headroom. The 6-hour cache in `cache.ts` is the correct mitigation, but users who clear browser storage will exhaust the daily limit in one trending scan. Consider:
1. Storing cache in `localStorage` with a cross-session TTL.
2. Reducing the universe to 10 stocks for free-tier builds.
3. Upgrading to Alpha Vantage premium ($50/month) for 75 req/min.

---

## 8. Data Provider Comparison Summary

| Criteria | Yahoo Finance (`yahoo-finance2`) | Alpha Vantage (free) | NSE Direct |
|---------|----------------------------------|---------------------|------------|
| NSE symbol format | `.NS` | `.BSE` (paradoxically) | Native NSE code |
| Rate limit | ~2000 req/hour (unofficial) | 25 req/day | No official API |
| Historical depth | 20+ years | 20+ years (full mode) | ~2003 |
| Adjusted close | Yes (`adjClose`) | Separate endpoint | No |
| Real-time delay | 15 min | 15–20 min | Real-time (scraping) |
| Index symbols | `^NSEI`, `^BSESN` | Not supported | Supported |
| Circuit limits | No | No | Yes |
| FII/DII data | No | No | Yes (CSV) |
| Delivery % | No | No | Yes (BHAV copy) |
| Promoter holding | No | No | BSE XML filing |
| ETF support | Yes | Partial | Yes |
| REIT support | Yes | Partial | Yes |
| SME stocks | Sparse | Very sparse | Yes |
| Cost | Free (unofficial) | Free (25/day) / Paid | Free (scraping only) |
| TypeScript library | `yahoo-finance2` (npm) | Manual fetch or `alphavantage` (npm) | Custom parser needed |

---

*Last updated: 2026-04-03. Verify NSE/BSE circuit band changes with SEBI circulars — bands are revised periodically.*
