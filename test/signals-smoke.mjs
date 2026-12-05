/**
 * Signal layer: multi-day capital flow, volume structure, RSI divergence.
 */
import assert from 'node:assert/strict'
import { capitalTrend, divergenceOf, readSignals, rsiSeries, volumeStructure } from '../lib/signals.js'

let checks = 0
function check(label, fn) {
  fn()
  console.log(`  ok ${label}`)
  checks += 1
}

function bars(closes, volumes = []) {
  return closes.map((close, index) => ({
    date: `2026-01-${String(index + 1).padStart(2, '0')}`,
    open: close - 0.3,
    close,
    high: close + 0.5,
    low: close - 0.6,
    volume: volumes[index] ?? 1000 + index * 20,
    amount: (volumes[index] ?? 1000) * close,
  }))
}

check('capital trend sums three and five days and counts the inflow streak', () => {
  const flows = [1, 2, 3, -4, 5, 6, 7].map((net) => ({ netAmount: net * 1e8, large: net * 0.6e8, super: net * 0.3e8, small: -net * 0.01e8, mid: 0 }))
  const trend = capitalTrend(flows)
  assert.equal(trend.available, true)
  assert.equal(trend.days3, 18e8)
  assert.equal(trend.days5, 17e8)
  assert.equal(trend.streak, 3)
  assert.ok(trend.bigShare > 0)
  assert.match(trend.note, /净流入/)
})

check('capital trend reports missing data instead of inventing zeros', () => {
  const trend = capitalTrend([])
  assert.equal(trend.available, false)
  assert.match(trend.note, /缺失/)
})

check('volume structure separates expanding up-days from expanding down-days', () => {
  const closes = [10, 12, 11, 13, 12, 14, 13, 15, 14, 16, 15]
  const volumes = [1000, 3000, 1000, 3000, 1000, 3000, 1000, 3000, 1000, 3000, 1000]
  const volume = volumeStructure(bars(closes, volumes))
  assert.equal(volume.available, true)
  assert.ok(volume.ratio > 2, `up/down ratio ${volume.ratio}`)
  assert.match(volume.note, /上涨日均量/)
})

check('a pullback on heavier volume is warned about', () => {
  const closes = [16, 14, 15, 13, 14, 12, 13, 11, 12, 10, 11]
  const volumes = [1000, 4000, 1000, 4000, 1000, 4000, 1000, 4000, 1000, 4000, 1000]
  const { warnings } = readSignals({ klines: bars(closes, volumes), flows: [], ret5: -4 })
  assert.ok(warnings.some((line) => /回调放量/.test(line)))
})

check('rsi rises with a monotonic series and stays inside 0-100', () => {
  const rsi = rsiSeries([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 6)
  const last = rsi.at(-1)
  assert.ok(last > 90 && last <= 100)
  assert.equal(rsi[0], null)
})

check('a higher price high with a lower RSI high is a top divergence', () => {
  // Strong run, small pullback, weaker second push with a shallow tape.
  const closes = [
    10, 10.4, 10.8, 11.2, 11.6, 12, 12.4, 12.8, 13.2, 13.6, 14, 14.4,
    13.4, 13.6, 13.8, 14.0, 14.1, 14.2, 14.3, 14.35, 14.4, 14.45,
  ]
  const found = divergenceOf(bars(closes))
  assert.equal(found.divergence, 'top')
  assert.match(found.note, /顶背离/)
})

check('price up but money leaving is called out as a warning', () => {
  const flows = [-1e8, -2e8, -1e8, -3e8, -2e8].map((netAmount) => ({ netAmount, large: netAmount, super: 0, small: 0, mid: 0 }))
  const { warnings } = readSignals({ klines: bars([10, 10.2, 10.4, 10.6, 10.8, 11, 11.2, 11.4, 11.6, 11.8]), flows, ret5: 6 })
  assert.ok(warnings.some((line) => /价涨钱走/.test(line)))
})

console.log(`\nsignals smoke: ${checks} checks passed`)
