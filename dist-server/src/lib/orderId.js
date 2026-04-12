import dayjs from 'dayjs';
// In-memory counter per day — resets when the date changes.
const counters = {};
export function generateOrderId(agentId) {
    const dateStr = dayjs().format('YYYYMMDD');
    const shortAgent = agentId
        .split('_')
        .slice(0, 2)
        .join('')
        .toUpperCase()
        .slice(0, 6);
    if (!counters[dateStr]) {
        // Clear previous days to avoid memory leak
        for (const key of Object.keys(counters)) {
            if (key !== dateStr)
                delete counters[key];
        }
        counters[dateStr] = 0;
    }
    counters[dateStr]++;
    const seq = String(counters[dateStr]).padStart(4, '0');
    return `ORD-${dateStr}-${shortAgent}-${seq}`;
}
