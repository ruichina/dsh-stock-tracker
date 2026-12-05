/**
 * TTL cache for the slow half of a scan, in two layers: memory and disk.
 *
 * A scan touches ~5 endpoints per stock (daily bars, capital flows,
 * announcements, the financial report, the snapshot) while only the price
 * actually moves by the second. Forgetting that block on every restart means
 * the first scan after each app launch pays the full ~3s (or ~16s when the
 * Tencent WAF is throttling us), so successful blocks are also persisted to
 * `~/.dsh/stock-tracker/cache/<key>.json` and reused until they expire.
 *
 * Layer order on read: memory → disk → loader. Writes go to both. A failed
 * load is never cached, so the next scan retries the endpoint.
 *
 * Configuration:
 * - `DSH_STOCK_TRACKER_CACHE_TTL` — milliseconds; `0` disables the cache
 *   entirely (tests use this), negative/garbage falls back to 10 minutes.
 * - `DSH_STOCK_TRACKER_CACHE_DIR` — where the JSON blocks live; defaults to
 *   `cache/` next to the ledger file, which also keeps tests isolated.
 *
 * @module dsh-stock-tracker/cache
 */
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

/** Default lifetime of a cached per-stock block: 10 minutes. */
export const DEFAULT_TTL_MS = 10 * 60 * 1000;

const store = new Map();
let diskDir = null;
let writesSincePrune = 0;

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
 * Where cached blocks are written when no explicit directory is configured.
 * Following the ledger keeps a test that overrides `DSH_STOCK_TRACKER_LEDGER`
 * from touching the real cache.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function defaultCacheDir(env = process.env) {
  if (env?.DSH_STOCK_TRACKER_CACHE_DIR) return resolve(env.DSH_STOCK_TRACKER_CACHE_DIR);
  const ledger = env?.DSH_STOCK_TRACKER_LEDGER;
  if (ledger) return join(dirname(resolve(ledger)), 'cache');
  return join(homedir(), '.dsh', 'stock-tracker', 'cache');
}

/**
 * Point the disk layer at a directory (`null` turns persistence off).
 * @param {{dir?: string|null}} [options]
 */
export function configureCache(options = {}) {
  diskDir = options.dir === undefined || options.dir === null ? null : resolve(options.dir);
}

/** @returns {string|null} the directory in use, for diagnostics */
export function cacheDir() {
  return diskDir;
}

function safeName(key) {
  return String(key).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120);
}

function diskPath(key) {
  return join(diskDir, `${safeName(key)}.json`);
}

async function readDisk(key, now) {
  if (diskDir === null) return undefined;
  try {
    const parsed = JSON.parse(await readFile(diskPath(key), 'utf8'));
    if (parsed === null || typeof parsed !== 'object') return undefined;
    if (!(Number(parsed.expires) > now)) return undefined;
    return { value: parsed.value, expires: Number(parsed.expires) };
  } catch {
    // Missing, half-written or hand-edited file: treat as a miss.
    return undefined;
  }
}

async function writeDisk(key, value, expires) {
  if (diskDir === null) return;
  try {
    await mkdir(diskDir, { recursive: true });
    await writeFile(diskPath(key), JSON.stringify({ key, expires, value }), 'utf8');
    writesSincePrune += 1;
    if (writesSincePrune >= 20) {
      writesSincePrune = 0;
      void pruneDisk();
    }
  } catch {
    // The cache is an optimisation; a read-only home must not fail a scan.
  }
}

/**
 * Delete expired block files. Safe to call at any time.
 * @returns {Promise<number>} how many files were removed
 */
export async function pruneDisk(now = Date.now()) {
  if (diskDir === null) return 0;
  let removed = 0;
  try {
    const names = await readdir(diskDir);
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const file = join(diskDir, name);
      try {
        const info = await stat(file);
        // The mtime is a cheap proxy; the authoritative expiry lives inside.
        if (now - info.mtimeMs > 24 * 60 * 60 * 1000) {
          await unlink(file);
          removed += 1;
          continue;
        }
        const parsed = JSON.parse(await readFile(file, 'utf8'));
        if (!(Number(parsed?.expires) > now)) {
          await unlink(file);
          removed += 1;
        }
      } catch {
        // racing writers: ignore
      }
    }
  } catch {
    // no directory yet
  }
  return removed;
}

/**
 * Run `loader` at most once per `ttl` milliseconds for a given key.
 * Concurrent callers share the in-flight promise, so a burst of scans does not
 * hit the same endpoint twice.
 *
 * @template T
 * @param {string} key
 * @param {number} ttl milliseconds, 0 = always reload (and never store)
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
    store.delete(key);
  }

  // The in-flight promise is registered before the disk read is awaited, so a
  // burst of scans shares one load instead of racing to read the same file.
  const pending = (async () => {
    const fromDisk = await readDisk(key, now);
    if (fromDisk !== undefined) {
      store.set(key, { value: fromDisk.value, expires: fromDisk.expires });
      return fromDisk.value;
    }
    try {
      const value = await loader();
      const expires = Date.now() + ttl;
      store.set(key, { value, expires });
      await writeDisk(key, value, expires);
      return value;
    } catch (error) {
      store.delete(key);
      throw error;
    }
  })();
  store.set(key, { pending, expires: now + ttl });
  return pending;
}

/** Drop every in-memory block (disk files stay). */
export function clearCache() {
  store.clear();
}

/** @returns {number} how many keys memory currently holds */
export function cacheSize() {
  return store.size;
}
