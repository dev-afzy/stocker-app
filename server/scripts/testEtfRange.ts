import 'dotenv/config';
import { growwFetch } from '../groww.js';

function toGrowwDate(d: Date) {
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().replace('T', ' ').substring(0, 19);
}

async function main() {
  const end = new Date('2026-04-12T00:00:00Z');
  for (const days of [365, 500, 700, 900, 1000, 1080]) {
    const start = new Date(end.getTime() - days * 86400000);
    try {
      const p = await growwFetch('/v1/historical/candle/range', {
        trading_symbol: 'BANKBEES',
        exchange: 'NSE', segment: 'CASH',
        start_time: toGrowwDate(start),
        end_time: toGrowwDate(end),
        interval_in_minutes: '1440',
      });
      const candles = (p['candles'] as any[]) ?? [];
      console.log(`${days}d: OK — ${candles.length} candles`);
    } catch(e) {
      console.log(`${days}d: FAIL — ${(e as Error).message.substring(0, 80)}`);
    }
  }
}
main();
