const PREFIX = 'stocker_'

interface CacheEntry<T> {
  data: T
  expires: number
}

export function setCache<T>(key: string, data: T, ttlMs: number): void {
  try {
    localStorage.setItem(
      PREFIX + key,
      JSON.stringify({ data, expires: Date.now() + ttlMs })
    )
  } catch {
    // Ignore storage errors (quota, private mode)
  }
}

export function getCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    if (!raw) return null
    const entry = JSON.parse(raw) as CacheEntry<T>
    if (Date.now() > entry.expires) {
      localStorage.removeItem(PREFIX + key)
      return null
    }
    return entry.data
  } catch {
    return null
  }
}

export function clearCache(): void {
  const keys = Object.keys(localStorage).filter(k => k.startsWith(PREFIX))
  keys.forEach(k => localStorage.removeItem(k))
}
