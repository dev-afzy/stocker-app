/**
 * CircuitBreaker — prevents runaway API calls.
 *
 * LEARNINGS.md: In-memory counters are NOT acceptable for isOpen state —
 * must persist to MongoDB so a tripped breaker survives server restarts.
 *
 * Uses raw collection access (mongoose.connection.db) — no Mongoose model needed.
 */

import mongoose from 'mongoose'

interface CircuitBreakerOptions {
  maxCalls?: number
  windowMs?: number
}

export class CircuitBreaker {
  private readonly name: string
  private readonly maxCalls: number
  private readonly windowMs: number
  private isOpen: boolean = false
  private callTimestamps: number[] = []

  constructor(name: string, opts: CircuitBreakerOptions = {}) {
    this.name = name
    this.maxCalls = opts.maxCalls ?? 500
    this.windowMs = opts.windowMs ?? 3_600_000 // 1 hour

    // Read persisted state — async, fire and forget on construction.
    // isOpen defaults to false until the async read resolves.
    this.loadPersistedState().catch(err =>
      console.warn(`[circuitBreaker] ${this.name} failed to load persisted state:`, err.message)
    )
  }

  private async loadPersistedState(): Promise<void> {
    try {
      const col = mongoose.connection.db?.collection('system_states')
      if (!col) return
      const doc = await col.findOne({ key: this.name })
      if (doc && doc['isOpen'] === true) {
        this.isOpen = true
        console.warn(`[circuitBreaker] ${this.name} restored OPEN state from DB`)
      }
    } catch (err) {
      console.warn(`[circuitBreaker] ${this.name} DB read failed:`, (err as Error).message)
    }
  }

  private async persistState(): Promise<void> {
    try {
      const col = mongoose.connection.db?.collection('system_states')
      if (!col) return
      await col.updateOne(
        { key: this.name },
        { $set: { key: this.name, isOpen: this.isOpen, openedAt: this.isOpen ? new Date() : null } },
        { upsert: true }
      )
    } catch (err) {
      console.warn(`[circuitBreaker] ${this.name} DB write failed:`, (err as Error).message)
    }
  }

  check(): boolean {
    if (this.isOpen) return false

    const now = Date.now()
    this.callTimestamps = this.callTimestamps.filter(ts => now - ts < this.windowMs)

    if (this.callTimestamps.length >= this.maxCalls) {
      this.isOpen = true
      console.error(
        `[circuitBreaker] ${this.name} OPEN — ${this.callTimestamps.length} calls in ${this.windowMs}ms window`
      )
      this.persistState().catch(err =>
        console.warn(`[circuitBreaker] ${this.name} persist-on-open failed:`, err.message)
      )
      return false
    }

    this.callTimestamps.push(now)
    return true
  }

  reset(): void {
    this.isOpen = false
    this.callTimestamps = []
    this.persistState().catch(err =>
      console.warn(`[circuitBreaker] ${this.name} persist-on-reset failed:`, err.message)
    )
  }
}

// Pre-built instances — import these wherever needed
export const growwBreaker = new CircuitBreaker('Groww', { maxCalls: 500, windowMs: 3_600_000 })
export const nseBreaker = new CircuitBreaker('NSE', { maxCalls: 300, windowMs: 3_600_000 })
