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
import { cacheSize, clearCache, through, cacheTtlMs, DEFAULT_TTL_MS } from '../lib/cache.js';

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

console.log(`cache smoke: ${checks} checks failed 0 — ok`);
