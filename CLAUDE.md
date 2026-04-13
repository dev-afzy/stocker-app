# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install          # install dependencies
npm run build        # compile TypeScript → dist/
npm run dev          # run without build step (via tsx)
npm start            # run compiled output
```

No test runner is configured.

## Architecture

This is a single-file MCP server (`src/index.ts`) that exposes three tools to Claude via the stdio transport:

- **`get_stock_quote`** — real-time quote via Groww `/v1/live-data/quote`
- **`get_stock_history`** — daily OHLCV candles via Groww `/v1/historical/candle/range` (up to 1080 days)
- **`search_stock_symbol`** — filters Groww instruments CSV (cached in memory)

All three tools share `growwFetch()`, which sets the Bearer token, `Accept`, and `X-API-VERSION` headers. The env var is `GROWW_API_KEY`.

The compiled entry point is `dist/index.js`. Claude Desktop should be pointed at that file, not the `src/` source.

## Connecting to Claude Desktop

Edit `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "stock-mcp": {
      "command": "node",
      "args": ["/FULL/PATH/TO/STOCKER/dist/index.js"],
      "env": {
        "GROWW_API_KEY": "YOUR_KEY"
      }
    }
  }
}
```

Run `npm run build` before restarting Claude Desktop after any source change.

## Groww API limits

Paid subscription required: ₹499+taxes/month from Groww account settings → Trading APIs.
Rate limits: 10 req/s, 300 req/min, 5000 req/day (live data).
No `.BSE`/`.NSE` suffix needed — pass `exchange` (NSE/BSE) and `trading_symbol` separately.
