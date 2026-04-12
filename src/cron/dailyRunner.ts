/**
 * dailyRunner — 09:30 IST weekdays.
 *
 * Reads the pre-market circuit breaker flag from DailyRunState (written at 09:10
 * by checkPreMarketGap.ts) and skips all agent signal generation when active.
 *
 * NOTE: This is a stub. Full agent dispatch logic will be added in a future sprint.
 * The circuit breaker guard (AC21) is wired here so it is in place before
 * the agent dispatch loop is implemented.
 */

import dayjs from 'dayjs'
import { withLock } from '../../server/lib/withLock.js'
import { DailyRunState } from '../../server/models/DailyRunState.js'

export async function runDailyRunner(): Promise<void> {
  await withLock('dailyRunner', async () => {
    const todayKey = dayjs().format('YYYY-MM-DD')

    // AC21: Read marketCircuitBreaker before dispatching agents.
    // Written at 09:10 by checkPreMarketGap.ts.
    // If true, skip all signal generation for the day.
    let state = null
    try {
      state = await DailyRunState.findOne({ todayKey }).lean()
    } catch (err) {
      console.warn('[dailyRunner] DailyRunState read failed (non-fatal):', (err as Error).message)
      // Non-fatal: if we cannot read state, proceed cautiously (do not skip agents)
    }

    if (state?.marketCircuitBreaker === true) {
      console.log(
        `[dailyRunner] CIRCUIT_BREAKER: ${state.circuitBreakerReason ?? 'unknown reason'} -- skipping all agents`
      )
      return
    }

    // TODO: Agent dispatch loop will be added here in a future sprint.
    console.log('[dailyRunner] Circuit breaker clear — agent dispatch not yet implemented')
  })
}
