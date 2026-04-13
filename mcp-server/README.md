# stock-mcp

An MCP server that gives Claude real-time Indian stock data via Alpha Vantage.

## Tools exposed
| Tool | Description |
|------|-------------|
| `get_stock_quote` | Real-time price, change, volume for any stock |
| `get_stock_history` | Daily OHLCV for up to 100 days |
| `search_stock_symbol` | Find the exact ticker for a company name |

## Indian stock symbols
Append `.BSE` or `.NSE` to the ticker:
- NTPC → `NTPC.BSE`
- Reliance → `RELIANCE.BSE`
- HDFC Bank → `HDFCBANK.BSE`
- Infosys → `INFY.BSE`

---

## Step 1 — Get a free Alpha Vantage API key
1. Go to https://www.alphavantage.co/support/#api-key
2. Fill the form and get your free key (instant, no credit card)
3. Free tier: **25 requests/day**, 5 requests/minute

---

## Step 2 — Install dependencies
```bash
cd stock-mcp
npm install
```

---

## Step 3 — Connect to Claude Desktop
Edit your Claude Desktop config file:

**macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
**Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

Add this block inside `"mcpServers"`:

```json
{
  "mcpServers": {
    "stock-mcp": {
      "command": "node",
      "args": ["/FULL/PATH/TO/stock-mcp/index.js"],
      "env": {
        "ALPHA_VANTAGE_API_KEY": "YOUR_API_KEY_HERE"
      }
    }
  }
}
```

Replace `/FULL/PATH/TO/stock-mcp/` with the actual path on your machine.

---

## Step 4 — Restart Claude Desktop
Quit and reopen Claude Desktop. You should see the stock-mcp tools listed.

---

## Step 5 — Test it
Ask Claude:
- *"Get the latest quote for NTPC.BSE"*
- *"Show me 30 days of price history for RELIANCE.BSE"*
- *"Search for HDFC Bank stock symbol"*

---

## Connect to Claude Code (CLI)
```bash
ALPHA_VANTAGE_API_KEY=your_key claude mcp add stock-mcp -- node /FULL/PATH/TO/stock-mcp/index.js
```
