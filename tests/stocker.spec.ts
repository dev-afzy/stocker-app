/**
 * Playwright diagnostic test for Stocker app
 * Run: npx playwright test test-stocker.spec.ts --reporter=line
 */

import { test, expect } from '@playwright/test'

const BASE = 'http://localhost:5173'
const SYMBOL = 'RELIANCE.NS'

test.describe('Stocker - API integration', () => {

  test('finnhub/profile returns company data', async ({ request }) => {
    const res = await request.get('http://localhost:3001/finnhub/profile?symbol=RELIANCE.NS')
    expect(res.status()).toBe(200)
    const body = await res.json()
    expect(body.shortName).toBeTruthy()
    expect(body.sector).toBeTruthy()
    console.log('Profile:', body.shortName, '|', body.sector, '|', body.industry)
  })

  test('finnhub/financials returns keyStats with PE', async ({ request }) => {
    const res = await request.get('http://localhost:3001/finnhub/financials?symbol=RELIANCE.NS')
    expect(res.status()).toBe(200)
    const body = await res.json()
    expect(body.keyStats).toBeTruthy()
    console.log('PE:', body.keyStats.trailingPE)
    console.log('52W High:', body.keyStats.weekHigh52)
    console.log('52W Low:', body.keyStats.weekLow52)
    console.log('VWAP:', body.keyStats.vwap)
    console.log('Sector PE:', body.keyStats.sectorPe)
    console.log('Shares Outstanding:', body.keyStats.sharesOutstanding)
  })

  test('finnhub/news returns articles', async ({ request }) => {
    const res = await request.get('http://localhost:3001/finnhub/news?symbol=RELIANCE.NS')
    expect(res.status()).toBe(200)
    const body = await res.json()
    console.log('News articles:', body.length)
    if (body.length > 0) {
      console.log('First article:', body[0].title?.slice(0, 80))
      console.log('Publisher:', body[0].publisher)
    }
    expect(Array.isArray(body)).toBe(true)
    expect(body.length).toBeGreaterThan(0)
  })

  test('groww/quote returns live price', async ({ request }) => {
    const res = await request.get('http://localhost:3001/groww/quote?symbol=RELIANCE.NS')
    expect(res.status()).toBe(200)
    const body = await res.json()
    console.log('Price:', body.regularMarketPrice)
    console.log('52W H/L:', body.fiftyTwoWeekHigh, '/', body.fiftyTwoWeekLow)
    expect(body.regularMarketPrice).toBeGreaterThan(0)
  })

  test('frontend - fundamentals panel shows NSE data', async ({ page }) => {
    // Track all finnhub API calls
    const finnhubCalls: string[] = []
    page.on('request', req => {
      if (req.url().includes('/finnhub/')) finnhubCalls.push(req.url())
    })

    // Clear localStorage before test
    await page.goto(BASE)
    await page.evaluate(() => {
      Object.keys(localStorage)
        .filter(k => k.startsWith('stocker_'))
        .forEach(k => localStorage.removeItem(k))
    })

    // Search for RELIANCE.NS
    await page.getByPlaceholder(/search/i).fill(SYMBOL)
    await page.getByPlaceholder(/search/i).press('Enter')

    // Wait for quote to load
    await page.waitForSelector('text=₹', { timeout: 15000 })

    // Click Fundamentals tab
    await page.getByRole('button', { name: /fundamentals/i }).click()

    // Wait for detail data
    await page.waitForTimeout(5000)

    // Report all finnhub calls made
    console.log('\n=== Finnhub API calls made ===')
    finnhubCalls.forEach(url => console.log(' ', url))
    if (finnhubCalls.length === 0) {
      console.log('  ⚠️  NO finnhub calls made — data is served from localStorage cache')
    }

    // Check for visible data in fundamentals panel
    const bodyText = await page.locator('body').innerText()
    const hasPE = /P\/E.*\d/.test(bodyText) || /18\.\d{1,2}/.test(bodyText)
    const hasSector = /oil|gas|fuel|energy|refin/i.test(bodyText)
    const has52W = /52W|1,611|1,114/i.test(bodyText)

    console.log('\n=== Fundamentals panel content ===')
    console.log('Has PE ratio:', hasPE)
    console.log('Has sector:', hasSector)
    console.log('Has 52W data:', has52W)

    // Take screenshot
    await page.screenshot({ path: 'test-fundamentals.png', fullPage: false })
    console.log('Screenshot saved: test-fundamentals.png')

    expect(finnhubCalls.length).toBeGreaterThan(0)
    expect(hasPE || hasSector || has52W).toBe(true)
  })

  test('frontend - news tab shows articles', async ({ page }) => {
    const newsCalls: string[] = []
    page.on('response', async res => {
      if (res.url().includes('/finnhub/news')) {
        const body = await res.json().catch(() => [])
        console.log('News response:', Array.isArray(body) ? body.length + ' articles' : body)
        newsCalls.push(res.url())
      }
    })

    await page.goto(BASE)
    await page.evaluate(() => {
      Object.keys(localStorage).filter(k => k.startsWith('stocker_')).forEach(k => localStorage.removeItem(k))
    })

    await page.getByPlaceholder(/search/i).fill(SYMBOL)
    await page.getByPlaceholder(/search/i).press('Enter')
    await page.waitForSelector('text=₹', { timeout: 15000 })

    await page.getByRole('button', { name: /news/i }).click()
    await page.waitForTimeout(5000)

    await page.screenshot({ path: 'test-news.png' })
    console.log('Screenshot saved: test-news.png')

    const noNews = await page.getByText('No news articles found').isVisible().catch(() => false)
    console.log('Shows "no news":', noNews)
  })

})
