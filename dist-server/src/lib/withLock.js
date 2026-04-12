/**
 * withLock — in-memory cron concurrency guard.
 *
 * Prevents overlapping runs of the same named job.
 * Uses a module-level Map — safe to reset on server restart (per LEARNINGS.md:
 * in-memory counters are acceptable for locks but NOT for circuit breaker state).
 */
const locks = new Map();
export async function withLock(name, fn) {
    if (locks.get(name)) {
        console.warn(`[withLock] ${name} already running — skipping`);
        return;
    }
    locks.set(name, true);
    try {
        await fn();
    }
    catch (err) {
        console.error(`[withLock] ${name} threw:`, err.message);
        throw err;
    }
    finally {
        locks.set(name, false);
    }
}
