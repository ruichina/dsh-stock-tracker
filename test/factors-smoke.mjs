/**
 * Unit tests for the cross-sectional factor engine: no network, no ledger.
 */
import assert from 'node:assert/strict'
import {
  buildCrossSection, calibrate, describeFactors, FACTORS, neutralize, percentiles,
  rankIC, scoreCrossSection, winsorize, zscore,
} from '../lib/factors.js'

let failures = 0
let checks = 0

function check(label, fn) {
  checks += 1
  try {
    fn()
    console.log(`  ok  ${label}`)
  } catch (error) {
    failures += 1
    console.log(`  FAIL ${label}: ${error.message}`)
  }
}

function bars(closes, extras = {}) {
  return closes.map((close, index) => ({
    date: `2026-01-${String((index % 28) + 1).padStart(2, '0')}`,
    open: close,
    close,
    high: extras.high ?? close * 1.01,
    low: extras.low ?? close * 0.99,
    amount: 1e8,
  }))
}

check('winsorize clamps a single outlier to the MAD band', () => {
  const values = [1, 2, 2, 3, 3, 3, 4, 1000]
  const clamped = winsorize(values)
  assert.ok(clamped[7] < 1000, `outlier stayed at ${clamped[7]}`)
  assert.equal(clamped[3], 3)
})

check('zscore has mean 0 and unit deviation', () => {
  const values = [1, 2, 3, 4, 5]
  const z = zscore(values)
  const mean = z.reduce((sum, value) => sum + value, 0) / z.length
  assert.ok(Math.abs(mean) < 1e-9, `mean ${mean}`)
  const variance = z.reduce((sum, value) => sum + value * value, 0) / z.length
  assert.ok(Math.abs(variance - 1) < 1e-9, `variance ${variance}`)
})

check('neutralize removes the industry mean', () => {
  const values = [10, 12, 100, 102]
  const industries = ['a', 'a', 'b', 'b']
  const residual = neutralize(values, industries, [])
  assert.ok(Math.abs((residual[0] + residual[1]) / 2) < 1e-9)
  assert.ok(Math.abs((residual[2] + residual[3]) / 2) < 1e-9)
})

check('neutralize removes a size effect', () => {
  const caps = [1e9, 4e9, 1.6e10, 6.4e10, 2.56e11, 1.024e12, 4.096e12, 1.6384e13, 6.5536e13]
  const values = caps.map((cap) => Math.log(cap) * 3 + 1)
  const residual = neutralize(values, new Array(values.length).fill('x'), caps)
  for (const value of residual) assert.ok(Math.abs(value) < 1e-6, `residual ${value}`)
})

check('percentiles average ties', () => {
  const ranks = percentiles([10, 20, 20, 30])
  assert.deepEqual(ranks, [0, 0.5, 0.5, 1])
})

check('rankIC is 1 for a monotone pair and -1 for the reverse', () => {
  const forward = [1, 2, 3, 4, 5, 6, 7, 8]
  assert.ok(Math.abs(rankIC(forward, forward) - 1) < 1e-9)
  assert.ok(Math.abs(rankIC(forward, forward.map((value) => -value)) + 1) < 1e-9)
})

check('buildCrossSection orients a lower-is-better factor', () => {
  // ATR is direction -1, so the calmest stock must get the highest Z.
  const contexts = [0.01, 0.02, 0.04, 0.08].map((wiggle) => ({
    bars: Array.from({ length: 40 }, (_, index) => ({
      date: '2026-01-01', open: 10, close: 10, high: 10 * (1 + wiggle), low: 10 * (1 - wiggle), amount: 1e8,
    })),
    snapshot: { marketCap: 1e10, industry: 'x' },
  }))
  const section = buildCrossSection(contexts)
  const column = section.z.atr
  assert.ok(column[0] > column[3], `calm ${column[0]} vs wild ${column[3]}`)
})

check('scoreCrossSection keeps the 0-10 scale and ranks the strongest first', () => {
  const contexts = [1, 2, 3, 4, 5].map((step) => ({
    bars: Array.from({ length: 40 }, (_, index) => ({
      date: '2026-01-01',
      open: 10 + index * step * 0.1,
      close: 10 + index * step * 0.1,
      high: 10 + index * step * 0.1,
      low: 10 + index * step * 0.1,
      amount: 1e8,
    })),
    snapshot: { marketCap: 1e10, industry: 'x' },
  }))
  const section = buildCrossSection(contexts)
  const scored = scoreCrossSection(section, {}, [])
  assert.equal(scored.length, 5)
  for (const item of scored) {
    assert.ok(item.scoreTotal >= 0 && item.scoreTotal <= 10, `total ${item.scoreTotal}`)
    for (const value of Object.values(item.dims)) assert.ok(Number.isFinite(value))
  }
  assert.ok(scored[4].composite > scored[0].composite)
})

check('describeFactors reports raw values with readable text', () => {
  const contexts = [1, 2, 3].map((step) => ({
    bars: bars(Array.from({ length: 40 }, (_, index) => 10 + index * step)),
    snapshot: { marketCap: 1e10, industry: 'x' },
  }))
  const section = buildCrossSection(contexts)
  const explained = describeFactors(contexts[2], section, 2, {})
  assert.ok(explained.trend.length > 0)
  for (const item of explained.trend) {
    assert.equal(typeof item.text, 'string')
    assert.equal(typeof item.contribution, 'number')
  }
})

check('calibrate returns per-factor IC and non-negative weights', () => {
  const series = Array.from({ length: 24 }, (_, index) => ({
    code: String(index).padStart(6, '0'),
    bars: bars(Array.from({ length: 120 }, (_, day) => 10 + day * (0.05 + index * 0.01))),
  }))
  const result = calibrate({ series, horizon: 5, windows: 6 })
  assert.ok(result.windows > 0, 'no window had enough samples')
  assert.equal(typeof result.computed_at, 'string')
  for (const factor of FACTORS) {
    assert.ok(Object.prototype.hasOwnProperty.call(result.weights, factor.id), factor.id)
    assert.ok(result.weights[factor.id] >= 0, `${factor.id} weight ${result.weights[factor.id]}`)
  }
  const calibrated = Object.values(result.factors).filter((item) => item.calibrated)
  assert.ok(calibrated.length > 0, 'nothing was calibratable')
})

console.log(`\nfactor smoke: ${checks} checks, ${failures} failed`)
process.exit(failures === 0 ? 0 : 1)
