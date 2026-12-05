/**
 * Tiny in-process TTL cache for the slow half of a scan.
 *
 * A scan touches ~5 endpoints per stock (daily bars, capital flows,
 * announcements, the financial report, the snapshot) while only the price
 * actually moves by the second. Remembering that block for a few minutes turns
 * "click 刷新 again" from ~15s into ~1s, and it also keeps us well under the
 * providers' burst limits.
 *
 * The TTL is configurable so tests can switch the cache off:
 * `DSH_STOCK_TRACKER_CACHE_TTL=0` disables it, a negative value falls back to
 * the default (10 minutes).
 *
 * @module dsh-stock-tracker/cache
 */

/** Default lifetime of a cached per-stock block: 10 minutes. */
export const DEFAULT_TTL_MS = 10 * 60 * 1000;

const store = new Map();

/**
 * Effective TTL from the environment.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {number} milliseconds; 0 disables caching
 */
export function cacheTtlMs(env = process.env) {
  const raw = env?.DSH_STOCK_TRACKER_CACHE_TTL;
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_TTL_MS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return DEFAULT_TTL_MS;
  return Math.trunc(value);
}

/**
 * Run `loader` at most once per `ttl` milliseconds for a given key.
 * Concurrent callers share the in-flight promise, so a burst of scans does not
 * hit the same endpoint twice.
 *
 * @template T
 * @param {string} key
 * @param {number} ttl milliseconds, 0 = always reload
 * @param {() => Promise<T>} loader
 * @returns {Promise<T>}
 */
export async function through(key, ttl, loader) {
  if (!(ttl > 0)) return loader();
  const now = Date.now();
  const hit = store.get(key);
  if (hit !== undefined) {
    if (hit.pending !== undefined) return hit.pending;
    if (hit.expires > now) return hit.value;
  }
  const pending = (async () => {
    try {
      const value = await loader();
      store.set(key, { value, expires: Date.now() + ttl });
      return value;
    } catch (error) {
      // Failures are not cached: the next scan should retry the endpoint.
      store.delete(key);
      throw error;
    }
  })();
  store.set(key, { pending, expires: now + ttl });
  return pending;
}

/** Drop every cached block (tests and manual cache busting). */
export function clearCache() {
  store.clear();
}

/** @returns {number} how many keys are currently held */
export function cacheSize() {
  return store.size;
}
