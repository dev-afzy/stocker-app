/**
 * NSE India session-cookie client.
 *
 * NSE requires a valid session cookie obtained by visiting the homepage first.
 * Cookie TTL: 30 minutes. Refreshed automatically on expiry.
 * If NSE returns HTML (bot detection), throws with message containing "HTML".
 *
 * Uses Node.js built-in https — no new dependencies.
 */

import https from 'https'
import { IncomingMessage } from 'http'

const NSE_HOST = 'www.nseindia.com'
const SESSION_TTL = 30 * 60 * 1000 // 30 minutes

const NSE_HEADERS: Record<string, string> = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'application/json',
  'Accept-Language': 'en-IN,en;q=0.9',
  'Referer': 'https://www.nseindia.com',
  'X-Requested-With': 'XMLHttpRequest',
}

let sessionCookie: string | null = null
let sessionFetchedAt = 0

function httpsGetRaw(
  hostname: string,
  path: string,
  headers: Record<string, string>
): Promise<{ body: string; setCookieHeaders: string[] }> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      { hostname, path, headers },
      (res: IncomingMessage) => {
        const setCookieHeaders = (res.headers['set-cookie'] as string[] | undefined) ?? []
        let body = ''
        res.on('data', (chunk: Buffer) => (body += chunk.toString()))
        res.on('end', () => resolve({ body, setCookieHeaders }))
      }
    )
    req.on('error', reject)
    req.setTimeout(15_000, () => { req.destroy(); reject(new Error('NSE request timeout')) })
  })
}

async function refreshSession(): Promise<void> {
  console.log('[nseClient] Refreshing NSE session cookie')
  const { setCookieHeaders } = await httpsGetRaw(NSE_HOST, '/', {
    'User-Agent': NSE_HEADERS['User-Agent'],
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': NSE_HEADERS['Accept-Language'],
    'Referer': 'https://www.nseindia.com',
  })

  if (setCookieHeaders.length === 0) {
    console.warn('[nseClient] NSE homepage returned no set-cookie headers')
  }

  // Join all cookie values into a single Cookie header value
  sessionCookie = setCookieHeaders
    .map(c => c.split(';')[0])
    .join('; ')
  sessionFetchedAt = Date.now()
  console.log('[nseClient] Session cookie refreshed')
}

export async function nseGet(path: string): Promise<Record<string, unknown>> {
  // Refresh session if expired or never fetched
  if (!sessionCookie || Date.now() - sessionFetchedAt > SESSION_TTL) {
    await refreshSession()
  }

  const headers: Record<string, string> = {
    ...NSE_HEADERS,
    'Cookie': sessionCookie ?? '',
  }

  const { body } = await httpsGetRaw(NSE_HOST, path, headers)

  if (body.trimStart().startsWith('<')) {
    throw new Error('NSE returned HTML — bot detection or rate limit')
  }

  return JSON.parse(body) as Record<string, unknown>
}
