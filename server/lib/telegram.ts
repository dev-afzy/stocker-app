/**
 * Telegram notification utility.
 *
 * Sends messages to a Telegram chat via the Bot API.
 * Fail-silent: missing env vars or API errors must NOT block signal generation.
 *
 * Required env vars:
 *   TELEGRAM_BOT_TOKEN  — from @BotFather
 *   TELEGRAM_CHAT_ID    — numeric chat ID (get via getUpdates)
 *
 * Rate limit: max 1 message per second (conservative vs Telegram's 30/sec limit).
 */

const TELEGRAM_API_BASE = 'https://api.telegram.org';

// Track last send timestamp for rate limiting (1 msg/sec).
let _lastSentAt = 0;

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sends a plain-text or HTML message to the configured Telegram chat.
 * Returns true on success, false on any failure.
 * Never throws.
 */
export async function sendTelegramMessage(text: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    console.warn('[telegram] TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set — skipping notification');
    return false;
  }

  // Rate limit: ensure at least 1 second between sends.
  const now = Date.now();
  const elapsed = now - _lastSentAt;
  if (elapsed < 1000) {
    await sleep(1000 - elapsed);
  }

  try {
    const url = `${TELEGRAM_API_BASE}/bot${token}/sendMessage`;
    const body = JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
    });

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });

    _lastSentAt = Date.now();

    if (!response.ok) {
      const errText = await response.text().catch(() => '(unreadable)');
      console.warn(`[telegram] API error ${response.status}: ${errText}`);
      return false;
    }

    return true;
  } catch (err) {
    console.warn('[telegram] fetch failed (non-fatal):', (err as Error).message);
    return false;
  }
}

/**
 * Signal alert payload for a newly created PENDING order.
 */
export interface SignalAlertPayload {
  symbol: string;
  agentId: string;
  orderId: string;
  entryPrice: number;
  effectiveEntryPrice: number;
  stopLoss: number;
  target1: number;
  target2: number;
  positionSizeShares: number;
  capitalAtRisk: number;
  setup?: string;
  regime: string;
}

/**
 * Formats and sends a Telegram signal alert for a new PENDING order.
 * Returns true on success, false on any failure. Never throws.
 */
export async function sendSignalAlert(order: SignalAlertPayload): Promise<boolean> {
  const riskPerShare = order.effectiveEntryPrice - order.stopLoss;
  const rewardT1 = order.target1 - order.effectiveEntryPrice;
  const rr = riskPerShare > 0 ? (rewardT1 / riskPerShare).toFixed(1) : 'N/A';

  const fmt = (n: number): string =>
    n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const message = [
    `<b>NEW SIGNAL — ${order.agentId}</b>`,
    ``,
    `Symbol: <b>${order.symbol}</b>`,
    `Entry: Rs ${fmt(order.effectiveEntryPrice)}`,
    `Stop Loss: Rs ${fmt(order.stopLoss)}`,
    `Target 1: Rs ${fmt(order.target1)}`,
    `Target 2: Rs ${fmt(order.target2)}`,
    `Risk/Reward: ${rr}`,
    `Position Size: ${order.positionSizeShares} shares (Rs ${Math.round(order.capitalAtRisk).toLocaleString('en-IN')})`,
    order.setup ? `Setup: ${order.setup}` : null,
    `Regime: ${order.regime}`,
    ``,
    `Order ID: ${order.orderId}`,
    `Fill via: POST /api/orders/${order.orderId}/fill`,
  ]
    .filter((line) => line !== null)
    .join('\n');

  return sendTelegramMessage(message);
}
