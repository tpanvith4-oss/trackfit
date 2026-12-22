import { HttpError } from '../utils/HttpError.js';

/**
 * Small in-memory fixed-window rate limiter (per client IP + route). Enough to slow password
 * guessing on a single-instance server; use a shared store if the API ever runs on several.
 */
export function rateLimit({ windowMs, max, message = 'Too many attempts. Try again in a few minutes.' }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
  }, windowMs).unref();

  return (req, res, next) => {
    const key = `${req.ip}:${req.baseUrl}${req.path}`;
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    entry.count += 1;
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      next(new HttpError(429, message));
      return;
    }
    next();
  };
}
