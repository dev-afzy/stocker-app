# Multi-Agent Paper Trading System — Architecture Plan

## Question
Build a system of 20 AI sub-agents, each with a different trading strategy (candlestick analysis, news, sentiment). Each agent trades independently in simulation (no real trades). A synthesis agent (Opus) oversees all agents, detects market regime, decides which agents trade each day, and triggers post-mortems when trades close. Agents should learn from their mistakes and evolve over time. Underperforming agents get eliminated.

## Summary
The plan is to build an evolutionary multi-agent paper trading system where 20 AI sub-agents each specialise in a different strategy and market condition (bullish, bearish, volatile). Every trading day, a Claude Opus synthesis agent detects the current market regime, activates the right sub-agents, reviews their signals, and approves the final trades. When trades close, Opus writes a post-mortem explaining why the trade won or lost. Each agent's strategy document and learning notes get updated over time based on these post-mortems. Agents that consistently underperform are placed on probation and eventually eliminated. A dashboard tracks every agent's performance, open trades, and strategic evolution.

## Key Takeaways

- **20 agents, 4 market regimes** — Agents are grouped: 5 for bullish markets, 5 for bearish/defensive, 5 for volatile markets, 5 all-weather/experimental. The synthesis agent only activates agents suited to the current regime.
- **Profit Factor is the key metric** — Not win rate. Profit Factor = gross wins ÷ gross losses. Below 1.0 after 25 trades = probation. Below 1.0 after 50 trades = eliminated. Even an agent with 40% win rate can be excellent with 3:1 average R:R.
- **The learning loop has 3 layers** — Numeric params (auto-tuned per trade), qualitative learning notes (Opus writes after each loss, capped at 10), and full strategy rewrite by Opus (only after 5+ consecutive losses or sustained <40% win rate).
- **Agent convergence is a real risk** — If all 20 agents learn the same lessons, they become one strategy. The synthesis agent must actively preserve diversity, keeping regime-specialised agents alive even when they look bad short-term.
- **Cash Sentinel (Agent 6) is the baseline** — One agent deliberately does nothing in bearish markets. Any agent with a profit factor below 1.2 over 50 trades is worse than simply sitting in cash.
- **Build the ledger before the intelligence** — The orders collection, EOD price checker, and manual signal pipeline should all work before any Claude API calls are wired in.
- **API cost is manageable** — ~20K tokens per sub-agent × 20 + Opus overhead ≈ $1.25/day. Weekly Opus reviews add ~$0.50. Roughly $50/month total.

## The 20 Agents (Summary)

| # | Name | Regime | Strategy |
|---|---|---|---|
| 1 | VCP Momentum Hunter | Bullish | Volatility Contraction Pattern + volume dry-up |
| 2 | Breakout Chaser | Bullish | Tight consolidation + 2x volume breakout |
| 3 | Trend Rider | Bullish | Pullback to rising 20 EMA |
| 4 | Sector Leader | Bullish | Strongest stock in leading sector |
| 5 | Post-Earnings Momentum | Bullish | Gap-up continuation day 2–5 |
| 6 | Cash Sentinel | Bearish | Stays flat — measures opportunity cost |
| 7 | Oversold Bouncer | Bearish | RSI < 30 at major support |
| 8 | Quality Fortress | Bearish | High ROE, debt-free, above 200 DMA only |
| 9 | Bear Flag Fader | Bearish | Relief rallies in downtrend |
| 10 | Sector Rotator | Bearish | Rotates to outperforming sector |
| 11 | Range Trader | Volatile | Buys support, sells resistance |
| 12 | Volatility Breakout | Volatile | Low ATR compression → expansion entry |
| 13 | News Catalyst | Volatile | Earnings beat / analyst upgrade |
| 14 | Volume Spike Hunter | Volatile | 3× avg volume + positive price action |
| 15 | ORB Player | Volatile | 9:15–9:45 AM opening range break |
| 16 | Small Cap Rocket | All-weather | Midcap momentum |
| 17 | FnO Expiry Trader | All-weather | Expiry week calendar edge |
| 18 | Global Sync | All-weather | SGX Nifty + US overnight correlation |
| 19 | Multi-TF Confluence | All-weather | Daily + weekly + monthly aligned only |
| 20 | Contrarian Fader | All-weather | Fades extreme greed/fear |

## MongoDB Collections Needed

- `agents` — strategy, params, learning notes, performance stats, version history, status
- `orders` — entry/exit details, market snapshot at entry, P&L, post-mortem (Opus-generated)
- `agent_signals` — daily log of what each agent scanned and signalled
- `synthesis_reviews` — daily/weekly regime calls, approvals/rejections, agent updates

## Daily Schedule

- **06:00 IST** — Fetch market context (Nifty, VIX, FII/DII)
- **06:30 IST** — Fetch last 24h news headlines
- **09:30 IST** — Synthesis agent (Opus): detect regime, activate agents
- **09:45 IST** — 20 sub-agents run in parallel (Sonnet), produce signals
- **10:15 IST** — Synthesis agent aggregates, approves final trades, creates orders
- **16:15 IST** — EOD price check, stop/target evaluation, order status updates
- **17:00 IST** — Opus generates post-mortems for closed trades, writes learning notes
- **Friday 17:30** — Weekly Opus review: agent ranking, strategy rewrites, probation/elimination

## Action Items

- [ ] Phase 1: Create MongoDB collections — `orders`, `agents`, `synthesis_reviews`
- [ ] Phase 1: Seed 20 agent documents with initial strategies (no AI yet)
- [ ] Phase 1: Build order CRUD API endpoints and basic dashboard (order list, agent list)
- [ ] Phase 2: Set up node-cron daily runner (09:30, 16:15, 17:00 IST)
- [ ] Phase 2: Build EOD price checker + stop/target evaluator
- [ ] Phase 2: Test full pipeline with manual signal entry before adding AI
- [ ] Phase 3: Wire Claude API — Sonnet for sub-agents, Opus for synthesis
- [ ] Phase 3: Build synthesis agent regime detection prompt
- [ ] Phase 4: Build Opus post-mortem generator + learning notes writer
- [ ] Phase 4: Build weekly Opus review + probation/elimination logic
- [ ] Phase 5: Build full dashboard — leaderboard, agent detail pages, post-mortem feed
- [ ] Phase 6: Add Telegram alerts, backtesting runner, agent A/B variants

---
_Saved from Claude Code session — 2026-04-04_
