/**
 * Cache smoke test — no network.
 *
 * The scan reuses one cached block per stock (bars, flows, announcements,
 * financials, snapshot) for `cacheTtlMs`, so the rules that matter are: the
 * loader runs once inside the TTL, concurrent callers share one in-flight
 * promise, a zero TTL always reloads, and failures are not cached (a broken
 * endpoint must be retried on the next scan).
 */
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  cacheDir, cacheSize, clearCache, configureCache, defaultCacheDir, pruneDisk, through, cacheTtlMs, DEFAULT_TTL_MS,
} from '../lib/cache.js';

let checks = 0;
const check = async (label, run) => {
  checks += 1;
  await run();
  console.log(`  ok  ${label}`);
};

await check('the same key loads once inside its TTL', async () => {
  clearCache();
  let calls = 0;
  const first = await through('k', 60_000, async () => {
    calls += 1;
    return calls;
  });
  const second = await through('k', 60_000, async () => {
    calls += 1;
    return calls;
  });
  assert.equal(first, 1);
  assert.equal(second, 1);
  assert.equal(calls, 1);
});

await check('concurrent callers share one in-flight load', async () => {
  clearCache();
  let calls = 0;
  const load = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return calls;
  };
  const values = await Promise.all([through('c', 60_000, load), through('c', 60_000, load), through('c', 60_000, load)]);
  assert.deepEqual(values, [1, 1, 1]);
  assert.equal(calls, 1);
});

await check('a zero TTL bypasses the cache and leaves nothing behind', async () => {
  clearCache();
  let calls = 0;
  const load = async () => {
    calls += 1;
    return calls;
  };
  await through('z', 0, load);
  const again = await through('z', 0, load);
  assert.equal(again, 2);
  assert.equal(cacheSize(), 0);
});

await check('a failure is not cached, so the next scan retries', async () => {
  clearCache();
  let attempts = 0;
  const flaky = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('boom');
    return 'recovered';
  };
  await assert.rejects(through('f', 60_000, flaky), /boom/);
  const value = await through('f', 60_000, flaky);
  assert.equal(value, 'recovered');
  assert.equal(attempts, 2);
});

await check('an expired entry reloads', async () => {
  clearCache();
  let calls = 0;
  const load = async () => {
    calls += 1;
    return calls;
  };
  await through('e', 1, load);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const value = await through('e', 1, load);
  assert.equal(value, 2);
});

await check('the TTL setting honours 0, defaults sensibly and rejects negatives', async () => {
  assert.equal(cacheTtlMs({ DSH_STOCK_TRACKER_CACHE_TTL: '0' }), 0);
  assert.equal(cacheTtlMs({ DSH_STOCK_TRACKER_CACHE_TTL: '120000' }), 120_000);
  assert.equal(cacheTtlMs({ DSH_STOCK_TRACKER_CACHE_TTL: '-1' }), DEFAULT_TTL_MS);
  assert.equal(cacheTtlMs({}), DEFAULT_TTL_MS);
  assert.equal(cacheTtlMs({ DSH_STOCK_TRACKER_CACHE_TTL: 'abc' }), DEFAULT_TTL_MS);
});

/* ------------------------------------------------------------ disk layer */

const diskHome = await mkdtemp(join(tmpdir(), 'dsh-stock-cache-'));

await check('a block survives a restart because it was written to disk', async () => {
  clearCache();
  configureCache({ dir: diskHome });
  assert.equal(cacheDir(), diskHome);
  let calls = 0;
  await through('600519:enrich', 60_000, async () => {
    calls += 1;
    return { klines: [1, 2, 3], note: 'from network' };
  });
  const files = await readdir(diskHome);
  assert.ok(files.some((name) => name.endsWith('.json')), 'a block file was written');

  // Simulate a fresh process: memory gone, disk intact.
  clearCache();
  const value = await through('600519:enrich', 60_000, async () => {
    calls += 1;
    return { klines: [], note: 'should not run' };
  });
  assert.deepEqual(value.klines, [1, 2, 3]);
  assert.equal(value.note, 'from network');
  assert.equal(calls, 1);
});

await check('an expired disk block is ignored instead of served stale', async () => {
  clearCache();
  configureCache({ dir: diskHome });
  await through('expired:enrich', 1, async () => 'old');
  await new Promise((resolve) => setTimeout(resolve, 5));
  clearCache();
  const value = await through('expired:enrich', 60_000, async () => 'fresh');
  assert.equal(value, 'fresh');
});

await check('a failure is not persisted to disk', async () => {
  clearCache();
  configureCache({ dir: diskHome });
  await assert.rejects(through('broken:enrich', 60_000, async () => {
    throw new Error('network down');
  }), /network down/);
  const files = await readdir(diskHome);
  assert.ok(!files.some((name) => name.includes('broken')), 'nothing to reuse after a failure');
});

await check('pruneDisk drops expired files but keeps live ones', async () => {
  clearCache();
  configureCache({ dir: diskHome });
  await through('live:enrich', 60_000, async () => 'keep');
  await through('stale:enrich', 1, async () => 'drop');
  await new Promise((resolve) => setTimeout(resolve, 5));
  const removed = await pruneDisk();
  assert.ok(removed >= 1, 'at least the stale block is gone');
  const files = await readdir(diskHome);
  assert.ok(files.some((name) => name.includes('live')), 'the live block survives');
  assert.ok(!files.some((name) => name.includes('stale')), 'the stale block is gone');
});

await check('the default directory follows the ledger override', async () => {
  const dir = defaultCacheDir({ DSH_STOCK_TRACKER_LEDGER: 'C:/tmp/ledger.json' });
  assert.match(String(dir).replace(/\\/g, '/'), /tmp\/cache$/);
  const explicit = defaultCacheDir({ DSH_STOCK_TRACKER_CACHE_DIR: 'C:/tmp/explicit-cache' });
  assert.match(String(explicit).replace(/\\/g, '/'), /explicit-cache$/);
  const fallback = defaultCacheDir({});
  assert.match(String(fallback).replace(/\\/g, '/'), /stock-tracker\/cache$/);
});

await check('configureCache(null) turns persistence off', async () => {
  clearCache();
  configureCache({ dir: null });
  assert.equal(cacheDir(), null);
  await through('memory-only', 60_000, async () => 'x');
  const files = await readdir(diskHome);
  assert.ok(!files.some((name) => name.includes('memory-only')));
  configureCache({ dir: diskHome });
});

await rm(diskHome, { recursive: true, force: true });
