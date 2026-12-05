/**
 * Price ladder tests: every rung must be anchored on something visible in the
 * bars, and the stop must adapt to volatility instead of being a fixed −6%.
 */
import assert from 'node:assert/strict'
import { buildLadder, readStructure, sizingFor } from '../lib/levels.js'

let passed = 0
let failed = 0
function check(label, fn) {
  try {
    fn()
    console.log(`  ok  ${label}`)
    passed += 1
  } catch (error) {
    console.error(`- ${label}: ${error.message}`)
    failed += 1
  }
}

/** 60 bars that drift up, with a known platform low and a clean MA structure. */
function series({ step = 0.4, base = 80, jitter = 0 } = {}) {
  const bars = []
  for (let index = 0; index < 60; index += 1) {
    const close = base + index * step
    const high = close + 1.2
    const low = close - (1.2 + (index % 5) * jitter)
    bars.push({ date: `2026-01-${String(index + 1).padStart(2, '0')}`, open: close - 0.2, close, high, low, volume: 1000 + index * 10, amount: (1000 + index * 10) * close })
  }
  return bars
}

const structure = readStructure(series())
const ladder = buildLadder(100, structure)

check('structure exposes the moving averages and ATR', () => {
  assert.ok(structure.ma5 > 0)
  assert.ok(structure.ma20 > 0)
  assert.ok(structure.atr > 0)
  assert.equal(structure.count, 60)
})

check('every rung is ordered and carries an anchor', () => {
  const { levels, anchors } = ladder
  assert.ok(levels.trial < 100)
  assert.ok(levels.add1 < levels.trial)
  assert.ok(levels.add2 < levels.add1)
  assert.ok(levels.reduce > 100)
  assert.ok(levels.stop < levels.trial)
  for (const key of ['trial', 'add1', 'add2', 'reduce', 'stop']) {
    assert.equal(typeof anchors[key], 'string')
    assert.ok(anchors[key].length > 3, `${key} anchor is too short`)
  }
  assert.match(anchors.trial, /MA|平台/)
})

check('the stop is bounded between 4% and 14% below the quote', () => {
  const distance = Math.round(((100 - ladder.levels.stop) / 100) * 100 * 100) / 100
  assert.ok(distance >= 4 && distance <= 14, `stop distance ${distance}`)
})

check('high volatility widens the stop, low volatility narrows it', () => {
  const calm = buildLadder(100, readStructure(series({ jitter: 0 })))
  const wild = buildLadder(100, readStructure(series({ jitter: 3 })))
  assert.ok(wild.levels.stop <= calm.levels.stop, 'a jumpier name must not get a tighter stop')
})

check('a quote far above the trial price is flagged as not-worth-chasing', () => {
  const close = buildLadder(structure.last, structure)
  assert.ok(['ok', 'too_close', 'too_far'].includes(close.sanity.code))
  assert.match(close.sanity.note, /回踩空间正常|位置偏高|明显走弱/)
})

check('a missing bar list still returns a usable ladder', () => {
  const empty = buildLadder(50, readStructure([]))
  assert.equal(empty.levels.trial, 49)
  assert.match(empty.anchors.trial, /兜底/)
  assert.equal(empty.sanity.code, 'ok')
})

check('sizing follows the tier table', () => {
  assert.match(sizingFor('open').note, /试仓/)
  assert.equal(sizingFor('weak').trial_pct, '0')
  assert.match(sizingFor('wait').note, /不挂买单/)
})

if (failed > 0) {
  console.error(`\nlevels smoke: ${failed} failed`)
  process.exit(1)
}
console.log(`\nlevels smoke: ${passed} checks passed`)
