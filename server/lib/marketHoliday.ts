/**
 * marketHoliday — NSE trading holiday check.
 *
 * Loads holiday list once at module import time from data/nse-holidays-2026.json.
 * Fail-open: if the file is missing or malformed, logs a warning and returns false
 * so cron jobs are not blocked by a file read error.
 *
 * Returns true for:
 *   - Weekends (Saturday = day 6, Sunday = day 0)
 *   - Any date in the JSON holiday list
 *
 * Date comparison uses YYYY-MM-DD string only — time component is ignored.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Two levels up from server/lib/ to reach the project root
const HOLIDAYS_FILE = path.join(__dirname, '../../data/nse-holidays-2026.json');

// Load once at module import time
let holidaySet: Set<string> = new Set();

try {
  const raw = fs.readFileSync(HOLIDAYS_FILE, 'utf-8');
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('Expected an array of date strings');
  }
  holidaySet = new Set(parsed as string[]);
  console.log(`[marketHoliday] Loaded ${holidaySet.size} NSE holidays from ${HOLIDAYS_FILE}`);
} catch (err) {
  console.warn(
    `[marketHoliday] WARNING: Could not load holiday calendar from ${HOLIDAYS_FILE} — ` +
    `isMarketHoliday() will only block weekends. Error: ${(err as Error).message}`
  );
}

/**
 * Returns true if the given date is a market holiday (NSE closed).
 * Covers weekends and all dates listed in nse-holidays-2026.json.
 */
export function isMarketHoliday(date: Date): boolean {
  const day = date.getDay(); // 0 = Sunday, 6 = Saturday
  if (day === 0 || day === 6) return true;

  // Format YYYY-MM-DD using UTC parts — ignore time component
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const dateStr = `${yyyy}-${mm}-${dd}`;

  return holidaySet.has(dateStr);
}
