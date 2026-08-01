/**
 * middlewares/rateLimit.ts
 *
 * A small fixed-window rate limiter with no external dependency.
 *
 * Tradeoff worth knowing: state lives in this process's memory. That is correct for the
 * current deployment (PM2 `instances: 1`) but does NOT survive a restart and would not be
 * shared across workers. The moment this app runs more than one instance, this must move
 * to Redis — which is the same constraint that forces a Redis adapter for Socket.IO rooms.
 * Both limits have the same root cause, so they get fixed together or not at all.
 */

import { Response, NextFunction } from 'express';
import { AuthRequest } from './authMiddleware';

interface Bucket {
  count: number;
  resetAt: number;
}

interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
  /** Defaults to authenticated user id, falling back to client IP. */
  keyBy?: (req: AuthRequest) => string;
}

const buckets = new Map<string, Bucket>();

// Drop expired buckets periodically so a stream of unique IPs cannot grow the map forever.
const SWEEP_INTERVAL_MS = 60_000;
const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}, SWEEP_INTERVAL_MS);
sweeper.unref();

const defaultKey = (req: AuthRequest): string =>
  req.user?.userId || req.ip || req.socket.remoteAddress || 'unknown';

export const rateLimit = (options: RateLimitOptions) => {
  const { windowMs, max, message = 'Too many requests. Please slow down.', keyBy = defaultKey } =
    options;

  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const key = `${req.method}:${req.baseUrl}${req.path}:${keyBy(req)}`;
    const now = Date.now();
    const bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    bucket.count += 1;

    if (bucket.count > max) {
      const retryAfterSec = Math.ceil((bucket.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: message, retryAfter: retryAfterSec });
      return;
    }

    next();
  };
};
