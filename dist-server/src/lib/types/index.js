// ─────────────────────────────────────────────────────────────────────────────
// Core domain types for the Yahoo Finance data layer
// All monetary values are in the instrument's native currency unless noted.
// All timestamps are Unix epoch seconds (YF convention) unless typed as string.
// ─────────────────────────────────────────────────────────────────────────────
// ── Error types ───────────────────────────────────────────────────────────────
export class YFError extends Error {
    code;
    constructor(message, code) {
        super(message);
        this.code = code;
        this.name = 'YFError';
    }
}
export class RateLimitError extends YFError {
    constructor(retryAfterSeconds) {
        super(retryAfterSeconds
            ? `Yahoo Finance rate limit hit. Retry after ${retryAfterSeconds}s.`
            : 'Yahoo Finance rate limit hit.', 'RATE_LIMIT');
        this.name = 'RateLimitError';
        this.retryAfterSeconds = retryAfterSeconds ?? null;
    }
    retryAfterSeconds;
}
export class SymbolNotFoundError extends YFError {
    constructor(symbol) {
        super(`Symbol "${symbol}" was not found on Yahoo Finance.`, 'SYMBOL_NOT_FOUND');
        this.name = 'SymbolNotFoundError';
        this.symbol = symbol;
    }
    symbol;
}
export class NetworkError extends YFError {
    statusCode;
    constructor(message, statusCode) {
        super(message, 'NETWORK_ERROR');
        this.statusCode = statusCode;
        this.name = 'NetworkError';
    }
}
export class ParseError extends YFError {
    raw;
    constructor(message, raw) {
        super(message, 'PARSE_ERROR');
        this.raw = raw;
        this.name = 'ParseError';
    }
}
