#!/usr/bin/env node
/**
 * Express proxy server for Yahoo Finance API.
 *
 * Responsibilities:
 *  - Manage Yahoo Finance crumb + cookie lifecycle (crumb.ts)
 *  - Proxy all /yf/query1/* and /yf/query2/* requests to Yahoo Finance
 *  - Inject required headers (UA, Referer, Cookie, crumb query param)
 *  - Add CORS headers so the browser accepts the response
 *  - Serve the Vite build (dist/) in production
 *  - Cache responses server-side to reduce outbound YF requests
 */
import 'dotenv/config';
import http from 'http';
import https from 'https';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { getCrumbState, invalidateAndRefresh, mergeResponseCookies } from './crumb.js';
import { handleGrowwQuote, handleGrowwHistory, handleGrowwSearch, handleGrowwMovers, handleGrowwSectors } from './groww.js';
import { handleFinnhubProfile, handleFinnhubFinancials, handleFinnhubEarnings, handleFinnhubRecommendations, handleFinnhubNews } from './finnhub.js';
import express from 'express';
import { connectDB } from '../src/lib/db.js';
import agentRoutes from '../src/routes/agents.js';
import orderRoutes from '../src/routes/orders.js';
import marketContextRoutes from '../src/routes/marketContext.js';
import { registerMarketContextJob } from '../src/cron/marketContextJob.js';
import { registerEarningsGuardJob } from '../src/cron/earningsGuardJob.js';
import { registerEodPriceCheckJob } from '../src/cron/eodPriceCheckJob.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT ?? '3001', 10);
const IS_PROD = process.env.NODE_ENV === 'production';
// ── Express app for API routes ──────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/agents', agentRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/market-context', marketContextRoutes);
// Connect to MongoDB — non-blocking, app starts regardless
connectDB();
// Register cron jobs
registerMarketContextJob();
registerEarningsGuardJob();
registerEodPriceCheckJob();
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const proxyCache = new Map();
const PROXY_TTL_MAP = {
    '/v7/finance/quote': 15_000, // 15s
    '/v8/finance/chart': 30_000, // 30s
    '/v10/finance/quoteSummary': 5 * 60_000, // 5min
    '/v11/finance/quoteSummary': 5 * 60_000,
    '/v1/finance/search': 10 * 60_000, // 10min
    '/v1/finance/screener': 5 * 60_000,
    '/v7/finance/options': 5 * 60_000,
    '/v1/finance/sectors': 60 * 60_000, // 1h
    '/v1/finance/trending': 5 * 60_000,
    '/v6/finance/quote/marketSummary': 30_000,
    '/v6/finance/recommendationsbysymbol': 60 * 60_000,
};
function getTTL(yfPath) {
    for (const [prefix, ttl] of Object.entries(PROXY_TTL_MAP)) {
        if (yfPath.startsWith(prefix))
            return ttl;
    }
    return 60_000; // default 60s
}
function getCacheKey(host, yfPath, query) {
    return `${host}${yfPath}?${query}`;
}
// ── Yahoo Finance proxy ───────────────────────────────────────────────────────
async function proxyYF(req, res, yfHost, yfPath) {
    // Strip the leading /yf/query1 or /yf/query2 prefix from the URL
    const rawUrl = req.url ?? '/';
    const queryStart = rawUrl.indexOf('?');
    const qs = queryStart !== -1 ? rawUrl.slice(queryStart + 1) : '';
    // Cache check
    const cacheKey = getCacheKey(yfHost, yfPath, qs);
    const cached = proxyCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < getTTL(yfPath)) {
        res.writeHead(200, {
            'Content-Type': cached.contentType,
            'Access-Control-Allow-Origin': '*',
            'X-Cache': 'HIT',
        });
        res.end(cached.body);
        return;
    }
    let crumbState;
    try {
        crumbState = await getCrumbState();
    }
    catch (err) {
        console.error(`[proxy] crumb unavailable for ${yfPath}:`, err.message);
        res.writeHead(503, { 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: 'Yahoo Finance crumb unavailable. Try again in a moment.' }));
        return;
    }
    // Append crumb to query string
    const fullQS = qs ? `${qs}&crumb=${encodeURIComponent(crumbState.crumb)}` : `crumb=${encodeURIComponent(crumbState.crumb)}`;
    const yfUrl = `https://${yfHost}.finance.yahoo.com${yfPath}?${fullQS}`;
    const doRequest = (url, cookie) => new Promise((resolve, reject) => {
        const reqOptions = new URL(url);
        const options = {
            hostname: reqOptions.hostname,
            path: reqOptions.pathname + reqOptions.search,
            method: 'GET',
            headers: {
                'User-Agent': UA,
                'Accept': 'application/json, text/plain, */*',
                'Accept-Language': 'en-US,en;q=0.9',
                'Referer': 'https://finance.yahoo.com/',
                'Origin': 'https://finance.yahoo.com',
                'Cookie': cookie,
                'Sec-Fetch-Dest': 'empty',
                'Sec-Fetch-Mode': 'cors',
                'Sec-Fetch-Site': 'same-site',
            },
        };
        const yfReq = https.request(options, yfRes => {
            let body = '';
            yfRes.on('data', (chunk) => (body += chunk.toString()));
            yfRes.on('end', () => resolve({ status: yfRes.statusCode ?? 500, headers: yfRes.headers, body }));
        });
        yfReq.on('error', reject);
        yfReq.setTimeout(15_000, () => { yfReq.destroy(); reject(new Error('YF request timeout')); });
        yfReq.end();
    });
    try {
        let yfRes = await doRequest(yfUrl, crumbState.cookieJar);
        // 401 → crumb expired, refresh and retry once
        if (yfRes.status === 401) {
            console.warn(`[proxy] 401 on ${yfPath} — refreshing crumb`);
            crumbState = await invalidateAndRefresh();
            const newQS = qs ? `${qs}&crumb=${encodeURIComponent(crumbState.crumb)}` : `crumb=${encodeURIComponent(crumbState.crumb)}`;
            const retryUrl = `https://${yfHost}.finance.yahoo.com${yfPath}?${newQS}`;
            yfRes = await doRequest(retryUrl, crumbState.cookieJar);
        }
        // Merge any rolling cookie updates
        mergeResponseCookies(yfRes.headers['set-cookie']);
        if (yfRes.status === 429) {
            const retryAfter = yfRes.headers['retry-after'] ?? '60';
            res.writeHead(429, { 'Retry-After': retryAfter, 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: 'Rate limited', retryAfter }));
            return;
        }
        if (yfRes.status === 403) {
            console.error(`[proxy] 403 on ${yfPath} — possible IP block`);
            res.writeHead(503, { 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: 'Yahoo Finance blocked this IP temporarily. Try again in 15+ minutes.' }));
            return;
        }
        const contentType = yfRes.headers['content-type'] ?? 'application/json';
        // Cache successful responses
        if (yfRes.status === 200) {
            proxyCache.set(cacheKey, { body: yfRes.body, contentType, ts: Date.now() });
            // Evict old entries periodically (keep cache under 500 entries)
            if (proxyCache.size > 500) {
                const oldest = [...proxyCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
                if (oldest)
                    proxyCache.delete(oldest[0]);
            }
        }
        res.writeHead(yfRes.status, {
            'Content-Type': contentType,
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, OPTIONS',
            'X-Cache': 'MISS',
        });
        res.end(yfRes.body);
    }
    catch (err) {
        console.error(`[proxy] error on ${yfPath}:`, err);
        res.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: 'Proxy error', message: err.message }));
    }
}
// ── Static file serving (production) ─────────────────────────────────────────
function serveStatic(req, res) {
    const distPath = path.resolve(__dirname, '../dist');
    let filePath = path.join(distPath, req.url === '/' ? 'index.html' : req.url ?? 'index.html');
    // Strip query string for file lookup
    const qIdx = filePath.indexOf('?');
    if (qIdx !== -1)
        filePath = filePath.slice(0, qIdx);
    const ext = path.extname(filePath);
    const mimeTypes = {
        '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
        '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon', '.woff2': 'font/woff2',
    };
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        res.writeHead(200, { 'Content-Type': mimeTypes[ext] ?? 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
    }
    else {
        // SPA fallback — serve index.html
        const indexPath = path.join(distPath, 'index.html');
        if (fs.existsSync(indexPath)) {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            fs.createReadStream(indexPath).pipe(res);
        }
        else {
            res.writeHead(404);
            res.end('Not found');
        }
    }
}
// ── Request router ────────────────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
    const url = req.url ?? '/';
    const method = req.method ?? 'GET';
    // CORS preflight
    if (method === 'OPTIONS') {
        res.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, OPTIONS',
            'Access-Control-Max-Age': '86400',
        });
        res.end();
        return;
    }
    // API routes (Express handles these)
    if (url.startsWith('/api/')) {
        app(req, res);
        return;
    }
    // Groww routes (quote, history, search, movers, sectors)
    if (url.startsWith('/groww/quote'))
        return handleGrowwQuote(req, res);
    if (url.startsWith('/groww/history'))
        return handleGrowwHistory(req, res);
    if (url.startsWith('/groww/search'))
        return handleGrowwSearch(req, res);
    if (url.startsWith('/groww/movers'))
        return handleGrowwMovers(req, res);
    if (url.startsWith('/groww/sectors'))
        return handleGrowwSectors(req, res);
    // Finnhub + RSS routes (fundamentals, news)
    if (url.startsWith('/finnhub/profile'))
        return handleFinnhubProfile(req, res);
    if (url.startsWith('/finnhub/financials'))
        return handleFinnhubFinancials(req, res);
    if (url.startsWith('/finnhub/earnings'))
        return handleFinnhubEarnings(req, res);
    if (url.startsWith('/finnhub/recommendations'))
        return handleFinnhubRecommendations(req, res);
    if (url.startsWith('/finnhub/news'))
        return handleFinnhubNews(req, res);
    // Yahoo Finance proxy routes
    if (url.startsWith('/yf/query1/')) {
        const yfPath = url.slice('/yf/query1'.length);
        const pathOnly = yfPath.split('?')[0];
        return proxyYF(req, res, 'query1', pathOnly);
    }
    if (url.startsWith('/yf/query2/')) {
        const yfPath = url.slice('/yf/query2'.length);
        const pathOnly = yfPath.split('?')[0];
        return proxyYF(req, res, 'query2', pathOnly);
    }
    // Health check
    if (url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ts: Date.now() }));
        return;
    }
    // Serve static in production
    if (IS_PROD) {
        serveStatic(req, res);
        return;
    }
    res.writeHead(404);
    res.end('Not found');
});
// ── Start ─────────────────────────────────────────────────────────────────────
// Pre-warm the crumb after a short delay (avoids 429 on rapid restarts)
setTimeout(() => {
    getCrumbState()
        .then(() => console.log('[crumb] pre-warmed'))
        .catch(err => console.warn('[crumb] pre-warm failed (will retry on first request):', err.message));
}, 5_000);
server.listen(PORT, () => {
    console.log(`[proxy] listening on http://localhost:${PORT}`);
    console.log(`[proxy] mode: ${IS_PROD ? 'production (serving dist/)' : 'development (proxy only)'}`);
});
