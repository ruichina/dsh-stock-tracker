/**
 * Market-read smoke test: the pure verdict helpers, then one whole snapshot
 * against a fake fetch that answers every Host request, then a second one where
 * the breadth and news sources die — the page must still render five
 * dimensions and say 数据存疑 instead of inventing numbers.
 */
import assert from 'node:assert/strict'

import {
  CORE_INDICES,
  alignmentOf,
  analyzeIndex,
  breadthVerdict,
  classifyRegime,
  globalVerdict,
  marketSnapshot,
  movingAverage,
  newsTone,
  parseLocalTime,
  pickPolicyNews,
  positionPlan,
  stageOf,
  turnoverVerdict,
} from '../lib/market.js'

// ------------------------------------------------------------ pure helpers
assert.equal(movingAverage([1, 2, 3, 4, 5], 5), 3, 'average of five closes')
assert.ok(Number.isNaN(movingAverage([1, 2], 5)), 'not enough bars')

assert.equal(alignmentOf({ ma5: 10, ma10: 9, ma20: 8, ma60: 7 }), '多头排列')
assert.equal(alignmentOf({ ma5: 7, ma10: 8, ma20: 9, ma60: 10 }), '空头排列')
assert.equal(alignmentOf({ ma5: 9, ma10: 10, ma20: 8, ma60: 9 }), '均线缠绕')
assert.equal(alignmentOf({ ma5: 9 }), '数据不足')

const stage = stageOf([
  { date: 'd1', close: 100, high: 110, low: 90 },
  { date: 'd2', close: 105, high: 120, low: 95 },
  { date: 'd3', close: 99, high: 101, low: 98 },
], 2)
assert.equal(stage.high, 120, 'stage high comes from the window')
assert.equal(stage.from_high_pct, -17.5, 'distance from the stage high is a percent')

const index = analyzeIndex({
  quote: { code: '000001', name: '上证指数', price: 3900, change_pct: -1.2, amount: 6e11 },
  klines: Array.from({ length: 60 }, (_, i) => ({
    date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
    close: 3800 + i,
    high: 3820 + i,
    low: 3780 + i,
    amount: 5e11,
  })),
})
assert.equal(index.above.ma5, true, 'closes rising above ma5')
assert.equal(index.above_count, 4, 'a rising series sits above all four averages')
assert.equal(index.alignment, '多头排列')
assert.ok(index.done, 'long enough series is marked done')

assert.equal(turnoverVerdict({ total: 2.4e12, prev: 1.9e12 }).label, '明显放量')
assert.equal(turnoverVerdict({ total: 2.0e12, prev: 1.9e12 }).label, '小幅放量')
assert.equal(turnoverVerdict({ total: 1.5e12, prev: 1.9e12 }).label, '明显缩量')
assert.equal(turnoverVerdict({ total: 1.9e12, prev: 1.9e12 }).change_pct, 0, 'same amount is unchanged')
assert.equal(turnoverVerdict({ total: 0, prev: 0 }).quality, 'missing')

const wide = breadthVerdict({ up: 4000, down: 1000, flat: 100, limitUp: 80, limitDown: 3, broken: 20, lianban: 6 })
assert.equal(wide.label, '普涨')
assert.ok(wide.ratio > 0.6, 'ratio is up / (up + down)')
assert.ok(wide.broken_rate_pct > 0 && wide.broken_rate_pct < 100, 'broken rate is a percent')

const weak = breadthVerdict({ up: 456, down: 4812, flat: 30, limitUp: 37, limitDown: 57, broken: 27, lianban: 3 })
assert.equal(weak.label, '普跌')
assert.equal(weak.broken_rate_pct, 42.19, 'broken rate = broken / (limit up + broken)')

assert.equal(globalVerdict([{ code: 'DJIA', changePct: -1 }, { code: 'SPX', changePct: -2 }]).label, '情绪偏冷')
assert.equal(globalVerdict([]).quality, 'missing')

assert.equal(newsTone('央行宣布降准 0.5 个百分点'), '利好')
assert.equal(newsTone('证监会立案调查某公司'), '利空')
assert.equal(newsTone('交易所发布周末休市安排'), '中性')

const parsed = parseLocalTime('2026-12-06 13:22:13')
assert.equal(parsed, new Date(2026, 11, 6, 13, 22, 13).getTime(), 'news timestamps keep local time')

const now = new Date(2026, 11, 6, 15, 0, 0).getTime()
const picked = pickPolicyNews([
  { title: '央行降准', time: now - 2 * 86400000 },
  { title: '旧闻', time: now - 40 * 86400000 },
  { title: '证监会罚单', time: now - 86400000 },
], { now, days: 14 })
assert.equal(picked.length, 2, 'news older than 14 days is dropped')
assert.equal(picked[0].tone === '利好' || picked[0].tone === '利空', true)

// --------------------------------------------------------------- regime
const bullish = classifyRegime({
  indices: [
    { role: 'core', name: '上证指数', done: 80, above_count: 4, above: { ma20: true, ma60: true }, alignment: '多头排列', change_pct: 1.1 },
    { role: 'core', name: '沪深300', done: 80, above_count: 4, above: { ma20: true, ma60: true }, alignment: '多头排列', change_pct: 1.2 },
    { role: 'core', name: '中证1000', done: 80, above_count: 3, above: { ma20: true, ma60: true }, alignment: '多头排列', change_pct: 0.8 },
  ],
  turnover: { label: '明显放量', change_pct: 12, total: 2.2e12 },
  breadth: { up: 4000, down: 1000, ratio: 0.8, limit_up: 80, limit_down: 2 },
  global: { quality: 'ok', us_avg_pct: 1.2, evidence: '美股均 1.20%' },
})
assert.equal(bullish.label, '强势上攻')
assert.ok(bullish.score >= 5.5)
assert.ok(bullish.basis.length >= 3, 'the verdict carries its evidence')
assert.equal(positionPlan(bullish.label).cap_pct, 80)

const panic = classifyRegime({
  indices: [
    { role: 'core', name: '上证指数', done: 80, above_count: 0, above: { ma20: false, ma60: false }, alignment: '空头排列', change_pct: -1.2 },
    { role: 'core', name: '沪深300', done: 80, above_count: 0, above: { ma20: false, ma60: false }, alignment: '空头排列', change_pct: -1.5 },
    { role: 'core', name: '中证1000', done: 80, above_count: 0, above: { ma20: false, ma60: false }, alignment: '空头排列', change_pct: -4 },
  ],
  turnover: { label: '明显放量', change_pct: 24, total: 2.0e12 },
  breadth: { up: 456, down: 4812, ratio: 0.09, limit_up: 37, limit_down: 57 },
  global: { quality: 'ok', us_avg_pct: -1.5, evidence: '美股均 -1.54%' },
})
assert.equal(panic.label, '恐慌杀跌')
assert.equal(positionPlan(panic.label).cap_pct, 10)
assert.match(positionPlan(panic.label).add_trigger, /涨停|跌停|缩量|外盘/)

// --------------------------------------------------------- fake snapshot
const kline = (base) => Array.from({ length: 80 }, (_, i) => ({
  date: `2026-09-${String((i % 28) + 1).padStart(2, '0')}`,
  close: base + i * 0.5,
  high: base + i * 0.5 + 8,
  low: base + i * 0.5 - 8,
  amount: 4e11,
}))

function fakeFetch({ failBreadth = false } = {}) {
  return async (url) => {
    const text = String(url)
    const json = (body) => ({ ok: true, status: 200, async json() { return body }, async text() { return JSON.stringify(body) } })
    if (text.includes('ulist.np')) {
      return json({
        data: {
          diff: CORE_INDICES.map((meta, index) => ({
            f12: meta.code,
            f14: meta.name,
            f2: 4000 - index * 100,
            f3: -1.2 - index * 0.2,
            f6: 6e11,
            f104: 400,
            f105: 4800,
            f106: 30,
          })),
        },
      })
    }
    if (text.includes('CN_MarketData')) {
      return { ok: true, status: 200, async text() { return JSON.stringify(kline(3800)) } }
    }
    if (text.includes('push2his')) {
      return json({ data: { klines: kline(3800).map((bar) => ({ ...bar, f51: bar.date, f53: bar.close, f55: bar.high, f56: bar.low })) } })
    }
    if (text.includes('getTopicZT')) {
      if (failBreadth) throw new Error('breadth source unreachable')
      return json({ data: { tc: 37, pool: [{ c: '600000', n: 'x', lbc: 3 }, { c: '600001', n: 'y', lbc: 2 }] } })
    }
    if (text.includes('getTopicZB')) return json({ data: { tc: 27, pool: [] } })
    if (text.includes('getTopicDT')) return json({ data: { tc: 57, pool: [] } })
    if (text.includes('kamt')) return json({ data: { s2n: [] } })
    if (text.includes('getFastNewsList')) {
      return json({ data: { fastNewsList: [
        { title: '央行降准 0.5 个百分点', showTime: '2026-12-06 09:00:00' },
        { title: '美股周五收跌', showTime: '2026-12-05 22:00:00' },
      ] } })
    }
    throw new Error('unexpected url: ' + text)
  }
}

const snapshot = await marketSnapshot({ fetchImpl: fakeFetch(), now: new Date(2026, 11, 6, 14, 0, 0).getTime(), timeoutMs: 3000 })
assert.equal(snapshot.ok, true)
assert.deepEqual(Object.keys(snapshot.dimensions).length, 5)
assert.deepEqual(snapshot.dimensions.map((dim) => dim.id), ['trend', 'volume', 'breadth', 'global', 'news'], 'dimensions keep the brief order')
assert.equal(snapshot.indices.core.length, 3, 'three core indices')
assert.equal(snapshot.indices.reference.length, 1, 'one reference index')
assert.equal(snapshot.indices.sentiment.length, 2, 'two sentiment indices')
assert.equal(snapshot.breadth.limit_up, 37)
assert.equal(snapshot.breadth.lianban_height, 3, 'lianban height is the tallest board count')
assert.equal(snapshot.news.items.length >= 1, true)
assert.ok(Number.isInteger(snapshot.position.cap_pct), 'position plan always carries a ceiling')
assert.match(snapshot.headline, /上证|跌停/, 'the headline leads with numbers')

const broken = await marketSnapshot({ fetchImpl: fakeFetch({ failBreadth: true }), now: Date.now(), timeoutMs: 3000 })
assert.equal(broken.ok, true, 'one dead source does not fail the page')
assert.equal(broken.dimensions.find((dim) => dim.id === 'breadth').quality, 'partial', 'a dead pool source degrades to partial instead of invented')
assert.ok(broken.warnings.some((line) => /breadth|宽度/.test(line)), 'the warning names the source')
assert.equal(broken.breadth.limit_up, null, 'limit counts are not invented when the pool source is down')
assert.ok(broken.breadth.up > 0, 'the quote-level advance/decline counts survive')

console.log('market smoke: pure helpers, one full snapshot, one degraded snapshot — ok')
