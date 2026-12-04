"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.llmRateLimiter = exports.shareRateLimiter = exports.SlidingWindowRateLimiter = void 0;
class SlidingWindowRateLimiter {
    maxRequests;
    windowMs;
    buckets = new Map();
    constructor(maxRequests, windowMs) {
        this.maxRequests = maxRequests;
        this.windowMs = windowMs;
    }
    check(key) {
        const now = Date.now();
        const cutoff = now - this.windowMs;
        const bucket = this.buckets.get(key) ?? { timestamps: [] };
        bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
        if (bucket.timestamps.length >= this.maxRequests) {
            const oldest = bucket.timestamps[0] ?? now;
            const retryAfterMs = Math.max(1000, oldest + this.windowMs - now);
            this.buckets.set(key, bucket);
            return { allowed: false, remaining: 0, retryAfterMs };
        }
        bucket.timestamps.push(now);
        this.buckets.set(key, bucket);
        // Opportunistic cleanup to keep memory bounded
        if (this.buckets.size > 1000) {
            for (const [k, b] of this.buckets.entries()) {
                if (b.timestamps.every((t) => t <= cutoff)) {
                    this.buckets.delete(k);
                }
            }
        }
        return {
            allowed: true,
            remaining: Math.max(0, this.maxRequests - bucket.timestamps.length),
            retryAfterMs: 0,
        };
    }
}
exports.SlidingWindowRateLimiter = SlidingWindowRateLimiter;
exports.shareRateLimiter = new SlidingWindowRateLimiter(30, 60_000);
exports.llmRateLimiter = new SlidingWindowRateLimiter(20, 60_000);
