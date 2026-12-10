import type { NextFunction, Request, Response } from 'express';

interface WindowBucket {
  timestamps: number[];
}

export interface SlidingRateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  keySelector?: (req: Request) => string | null;
  message?: string;
}

function resolveClientIp(req: Request): string {
  const forwarded = req.header('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function createStatelessRateLimiter(options: SlidingRateLimitOptions) {
  const store = new Map<string, WindowBucket>();
  let ops = 0;

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const identityKey = options.keySelector?.(req) || resolveClientIp(req);
    const key = `${options.keyPrefix}:${identityKey}`;

    let bucket = store.get(key);
    if (!bucket) {
      bucket = { timestamps: [] };
      store.set(key, bucket);
    }

    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    ops += 1;
    if (ops % 250 === 0 || store.size > 5000) {
      for (const [k, b] of store.entries()) {
        const active = b.timestamps.filter((ts) => ts > cutoff);
        if (active.length === 0) {
          store.delete(k);
        } else {
          b.timestamps = active;
        }
      }
    }

    if (bucket.timestamps.length >= options.maxRequests) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMITED',
        message:
          options.message ||
          'Too many verification requests in a short window. Please wait and retry.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    bucket.timestamps.push(now);
    next();
  };
}

/**
 * Bounded in-memory single-instance token-consumption guard.
 * Stops immediate double-submission cherry-picking on a single instance without
 * any database, while Move's `GameConfig.used_rounds` remains the authoritative
 * cross-instance on-chain replay protection.
 */
export class EphemeralTokenReplayGuard {
  private consumed = new Map<string, number>();
  private readonly maxEntries: number;

  constructor(maxEntries = 10_000) {
    this.maxEntries = maxEntries;
  }

  tryConsume(jti: string, expiresAtMs: number, nowMs: number = Date.now()): boolean {
    if (this.consumed.size >= this.maxEntries) {
      this.prune(nowMs);
    }
    const existingExp = this.consumed.get(jti);
    if (existingExp !== undefined && existingExp >= nowMs) {
      return false;
    }
    this.consumed.set(jti, expiresAtMs);
    return true;
  }

  private prune(nowMs: number): void {
    for (const [jti, exp] of this.consumed.entries()) {
      if (exp < nowMs) {
        this.consumed.delete(jti);
      }
    }
    if (this.consumed.size >= this.maxEntries) {
      // Evict oldest insertion entries if still full under burst load
      const overflow = this.consumed.size - Math.floor(this.maxEntries * 0.8);
      let count = 0;
      for (const k of this.consumed.keys()) {
        this.consumed.delete(k);
        count += 1;
        if (count >= overflow) break;
      }
    }
  }
}
