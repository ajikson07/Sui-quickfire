import type { NextFunction, Request, Response } from 'express';

interface Bucket {
  timestamps: number[];
}

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  message?: string;
}

const stores = new Map<string, Map<string, Bucket>>();
let requestCounter = 0;

function getClientIp(req: Request): string {
  const forwarded = req.header('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function createRateLimiter(options: RateLimitOptions) {
  const store = new Map<string, Bucket>();
  stores.set(options.keyPrefix, store);

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const ip = getClientIp(req);
    const key = `${options.keyPrefix}:${ip}`;

    let bucket = store.get(key);
    if (!bucket) {
      bucket = { timestamps: [] };
      store.set(key, bucket);
    }

    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    // Periodic lightweight cleanup to keep memory bounded
    requestCounter += 1;
    if (requestCounter % 500 === 0) {
      for (const [entryKey, entryBucket] of store.entries()) {
        const recent = entryBucket.timestamps.filter((ts) => ts > cutoff);
        if (recent.length === 0) {
          store.delete(entryKey);
        } else {
          entryBucket.timestamps = recent;
        }
      }
    }

    if (bucket.timestamps.length >= options.maxRequests) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(
        1,
        Math.ceil((oldest + options.windowMs - now) / 1000),
      );
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMITED',
        message:
          options.message ||
          'Too many requests right now. Please wait a few seconds and try again.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    bucket.timestamps.push(now);
    next();
  };
}

export function clearRateLimitersForTests(): void {
  for (const store of stores.values()) {
    store.clear();
  }
}
