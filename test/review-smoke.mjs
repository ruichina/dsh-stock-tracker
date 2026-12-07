import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  forwardReturns,
  historyFile,
  normalizeHorizon,
  readHistory,
  recordScan,
  reviewScanHistory,
  summarizeReturns,
} from '../lib/review-store.js'
import { peersForIndustry, scorePeerMoves } from '../lib/sector-map.js'

const home = await mkdtemp(join(tmpdir(), 'stock-review-'))
process.env.DSH_STOCK_TRACKER_LEDGER = join(home, 'stock-tracker', 'ledger.json')
const file = historyFile(process.env)

let checks = 0
async function check(label, fn) {
  await fn()
  checks += 1
  console.log(`  ok  ${label}`)
}

/** 一根 K 线的日期都造在「今天」之后不行——留痕日期取记录里的 date，所以 K 线从那天开始。 */
const bars = (dates, closes) => dates.map((date, index) => `${date},0,${closes[index]},0,0,0,0`)

const fakeFetch = (byCode) => async (url) => {
  const match = /[.]([0-9]{6})/.exec(url)
  const code = match === null ? '' : match[1]
  const rows = byCode[code] ?? []
  return { json: async () => ({ data: { klines: rows } }) }
}

await check('only 建仓档 gets written, weak/watch never pollute the hit rate', async () => {
  const result = await recordScan(
    [
      { code: '600000', name: '浦发银行', tier: 'open', score_total: 8.4, price: 10, levels: { trial: 9.8, stop: 9.2 }, industry: '银行' },
      { code: '600001', name: '被观察的', tier: 'wait', score_total: 7.1, price: 20, levels: { trial: 19.6, stop: 18.4 } },
      { code: '600002', name: '弱观察', tier: 'weak', score_total: 5.9, price: 30, levels: { trial: 29.4, stop: 27.6 } },
    ],
    { file, now: Date.parse('2026-12-01T02:00:00Z') },
  )
  assert.equal(result.written, 1)
  const rows = await readHistory({ file })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].code, '600000')
  assert.equal(rows[0].date, '2026-12-01')
  assert.equal(rows[0].trial, 9.8)
})

await check('a corrupt line is skipped instead of taking the whole review down', async () => {
  await writeFile(file, '{not json}\n' + JSON.stringify({ date: '2026-12-01', code: '600010', score: 8 }) + '\n', 'utf8')
  const rows = await readHistory({ file })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].code, '600010')
})

await check('forward returns are measured from the first bar at or after the record date', async () => {
  const rows = await forwardReturns({
    records: [{ date: '2026-12-01', code: '600000', score: 8.4, tier: 'open', price: 10 }],
    horizon: 2,
    fetchImpl: fakeFetch({
      '600000': bars(['2026-11-28', '2026-12-01', '2026-12-02', '2026-12-03'], [9.5, 10, 10.5, 11]),
    }),
  })
  assert.equal(rows[0].entry_date, '2026-12-01')
  assert.equal(rows[0].exit_date, '2026-12-03')
  assert.equal(rows[0].forward_pct, 10)
})

await check('records without enough forward bars report null instead of a fake number', async () => {
  const rows = await forwardReturns({
    records: [{ date: '2026-12-03', code: '600000', tier: 'open', price: 10 }],
    horizon: 5,
    fetchImpl: fakeFetch({ '600000': bars(['2026-12-03'], [10]) }),
  })
  assert.equal(rows[0].forward_pct, null)
  assert.match(rows[0].note, /样本还不足/)
})

await check('summary splits wins and losses and computes payoff', () => {
  const summary = summarizeReturns([{ forward_pct: 10 }, { forward_pct: -5 }, { forward_pct: 2 }, { forward_pct: null }])
  assert.equal(summary.count, 3)
  assert.equal(summary.win_rate, 66.7)
  assert.equal(summary.avg_return, 2.33)
  assert.equal(summary.avg_win, 6)
  assert.equal(summary.avg_loss, -5)
  assert.equal(summary.payoff, 1.2)
})

await check('a benchmark series turns forward returns into excess returns', async () => {
  // 个股从 10 → 11（+10%），沪深300 同期 4000 → 4100（+2.5%），超额应是 7.5。
  const rows = await forwardReturns({
    records: [{ date: '2026-12-01', code: '600000', tier: 'open', score: 8.4, price: 10 }],
    horizon: 2,
    fetchImpl: fakeFetch({
      '600000': bars(['2026-12-01', '2026-12-02', '2026-12-03'], [10, 10.5, 11]),
      '000300': bars(['2026-12-01', '2026-12-02', '2026-12-03'], [4000, 4050, 4100]),
    }),
  })
  assert.equal(rows[0].forward_pct, 10)
  assert.equal(rows[0].benchmark_pct, 2.5)
  assert.equal(rows[0].excess_pct, 7.5)
})

await check('a missing benchmark leaves the excess null instead of inventing zero', async () => {
  const rows = await forwardReturns({
    records: [{ date: '2026-12-01', code: '600000', tier: 'open', price: 10 }],
    horizon: 2,
    fetchImpl: fakeFetch({ '600000': bars(['2026-12-01', '2026-12-02', '2026-12-03'], [10, 10.5, 11]) }),
  })
  assert.equal(rows[0].forward_pct, 10)
  assert.equal(rows[0].benchmark_pct, null)
  assert.equal(rows[0].excess_pct, null)
})

await check('summary buckets scores, counts horizons and brackets the win rate', () => {
  const summary = summarizeReturns([
    { forward_pct: 6, forward_pct_5: 6, forward_pct_10: 8, forward_pct_20: 12, score: 8.5, excess_pct: 4 },
    { forward_pct: 3, forward_pct_5: 3, forward_pct_10: 2, forward_pct_20: 5, score: 7.4, excess_pct: 1 },
    { forward_pct: -4, forward_pct_5: -4, forward_pct_10: -6, forward_pct_20: -2, score: 6.8, excess_pct: -6 },
    { forward_pct: -6, forward_pct_5: -6, forward_pct_10: -5, forward_pct_20: -9, score: 6.2, excess_pct: -7 },
  ])
  // 分数越高、前向收益越高：四段均值必须是单调下降的。
  const averages = summary.by_bucket.map((bucket) => bucket.avg_return)
  assert.deepEqual(summary.by_bucket.map((bucket) => bucket.count), [1, 1, 1, 1])
  assert.deepEqual(averages, [6, 3, -4, -6])
  assert.equal(summary.multi_horizon.d5.count, 4)
  // d10 均值 (8 + 2 - 6 - 5) / 4 = -0.25，库里 round 默认两位小数
  assert.equal(summary.multi_horizon.d10.avg_return, -0.25, `d10 ${summary.multi_horizon.d10.avg_return}`)
  assert.equal(summary.multi_horizon.d20.win_rate, 50)
  assert.equal(summary.avg_excess, -2)
  assert.equal(summary.excess_win_rate, 50)
  const [low, high] = summary.win_rate_ci
  assert.ok(low <= summary.win_rate && summary.win_rate <= high, `ci ${low}-${high} vs ${summary.win_rate}`)
  assert.ok(low >= 0 && high <= 100, `ci out of range ${low}-${high}`)
})

await check('empty history says "no evidence" instead of 0% win rate', () => {
  const summary = summarizeReturns([])
  assert.equal(summary.count, 0)
  assert.equal(summary.win_rate, null)
})

await check('reviewScanHistory wires store, returns and summary together', async () => {
  await writeFile(
    file,
    JSON.stringify({ date: '2026-12-01', code: '600000', name: '浦发银行', tier: 'open', score: 8.4, price: 10 }) + '\n',
    'utf8',
  )
  const result = await reviewScanHistory({
    horizon: 3,
    fetchImpl: fakeFetch({ '600000': bars(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], [10, 10.1, 10.2, 10.4]) }),
    env: process.env,
  })
  assert.equal(result.horizon, 3)
  assert.equal(result.records.length, 1)
  assert.equal(result.records[0].forward_pct, 4)
  assert.equal(result.summary.win_rate, 100)
})

await check('horizon is clamped for both the tool and the route', () => {
  assert.equal(normalizeHorizon(undefined), 5)
  assert.equal(normalizeHorizon(1), 3)
  assert.equal(normalizeHorizon(99), 20)
  assert.equal(normalizeHorizon('7'), 7)
  assert.equal(normalizeHorizon('abc'), 5)
})

await check('industry maps to a sector peer set, unknown industries fall back', () => {
  assert.equal(peersForIndustry('半导体').label, '半导体')
  assert.equal(peersForIndustry('通信设备').label, '通信设备')
  assert.equal(peersForIndustry('银行'), null)
  assert.equal(peersForIndustry(null), null)
})

await check('peer score uses the same 2/1/0 ladder as the market score', () => {
  assert.equal(scorePeerMoves([{ name: '英伟达', changePct: 1.6 }, { name: '美光科技', changePct: 0.8 }]).score, 2)
  assert.equal(scorePeerMoves([{ name: '英伟达', changePct: 0.2 }]).score, 1)
  assert.equal(scorePeerMoves([{ name: '英伟达', changePct: -2.1 }]).score, 0)
  assert.equal(scorePeerMoves([]), null)
  assert.match(scorePeerMoves([{ name: '英伟达', changePct: -2.1 }]).reason, /产业链偏弱/)
})

await rm(home, { recursive: true, force: true })
console.log(`review smoke: ${checks} checks, 0 failed`)
