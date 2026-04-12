import 'dotenv/config';
import { growwFetch } from '../groww.js';

const now = new Date();
const start = new Date(now.getTime() - 365 * 86400000);

function toGrowwDate(d: Date) {
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().replace('T', ' ').substring(0, 19);
}

async function main() {
  for (const sym of ['BANKBEES', 'NIFTYBEES', 'SETFNIF50', 'ITETF', 'PHARMABEES']) {
    try {
      const p = await growwFetch('/v1/historical/candle/range', {
        trading_symbol: sym,
        exchange: 'NSE',
        segment: 'CASH',
        start_time: toGrowwDate(start),
        end_time: toGrowwDate(now),
        interval_in_minutes: '1440',
      });
      const candles = (p['candles'] as any[]) ?? [];
      console.log(sym + ': ' + candles.length + ' candles');
    } catch(e) {
      console.log(sym + ': ERROR — ' + (e as Error).message);
    }
  }
}
main();
