const PREFIX = 'stocker_';
export function setCache(key, data, ttlMs) {
    try {
        localStorage.setItem(PREFIX + key, JSON.stringify({ data, expires: Date.now() + ttlMs }));
    }
    catch {
        // Ignore storage errors (quota, private mode)
    }
}
export function getCache(key) {
    try {
        const raw = localStorage.getItem(PREFIX + key);
        if (!raw)
            return null;
        const entry = JSON.parse(raw);
        if (Date.now() > entry.expires) {
            localStorage.removeItem(PREFIX + key);
            return null;
        }
        return entry.data;
    }
    catch {
        return null;
    }
}
export function clearCache() {
    const keys = Object.keys(localStorage).filter(k => k.startsWith(PREFIX));
    keys.forEach(k => localStorage.removeItem(k));
}
