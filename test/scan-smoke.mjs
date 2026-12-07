process.env.DSH_STOCK_TRACKER_CACHE_TTL = '0'
/**
 * Scan smoke test — no network, no live ledger.
 *
 * Pins the three promises that must hold together:
 * 1. the board filter is code, not prompt text (growth/STAR never survive);
 * 2. the five dimensions are scored 0-2 server-side and sum without help;
 * 3. the quote-source credential never leaves the local settings object.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-scan-test-'))
// Keep the ledger (and the calibrated weights stored beside it) inside the temp
// home, otherwise a real factors.json on this machine changes the weights under us.
process.env.DSH_STOCK_TRACKER_LEDGER = join(process.env.DSH_HOME, 'stock-tracker', 'ledger.json')

const { installSchemasteryHook } = await import('./support/schemastery-hook.mjs')
installSchemasteryHook()

const {
  isMainBoard,
  scoreCapital,
  scoreTrend,
  scoreCatalyst,
  scorePerformance,
  scoreGlobal,
  scan,
  tierFor,
  rejectionFor,
  DIMENSION_WEIGHTS,
} = await import('../lib/scan.js')
const { resolveSettings, publicSettings } = await import('../lib/settings.js')

let checks = 0
let failed = 0

function check(name, fn) {
  try {
    fn()
    checks += 1
    console.log(`  ok  ${name}`)
  } catch (error) {
    failed += 1
    console.log(`  FAIL ${name}: ${error.message}`)
  }
}

/* ---------- board filter ---------- */

check('main board codes pass', () => {
  for (const code of ['600519', '601318', '603288', '605499', '000001', '001979', '002594', '003816']) {
    assert.equal(isMainBoard(code), true, code)
  }
})

check('growth and STAR codes are rejected', () => {
  for (const code of ['300750', '301236', '688981', '689009']) {
    assert.equal(isMainBoard(code), false, code)
  }
})

check('other exchanges and malformed codes are rejected', () => {
  for (const code of ['430047', '830799', '900901', '200002', '60051', '6005190', '', 'abcdef', null, 600519]) {
    assert.equal(isMainBoard(code), false, String(code))
  }
})

/* ---------- scoring ---------- */

check('capital: strong inflow scores 2, missing data scores 0', () => {
  assert.equal(scoreCapital({ netInflows: [2e8, 2e8, 2e8], amounts: [1e9, 1e9, 1e9] }).score, 2)
  assert.equal(scoreCapital({ netInflows: [1e7], amounts: [1e9] }).score, 0)
  assert.equal(scoreCapital({}).score, 0)
})

check('trend: only 20 bars is not enough', () => {
  const bars = Array.from({ length: 20 }, (_, i) => ({ close: 10 + i * 0.1 }))
  assert.equal(scoreTrend({ klines: bars }).score, 0)
  const enough = Array.from({ length: 21 }, (_, i) => ({ close: 10 + i * 0.1 }))
  assert.equal(scoreTrend({ klines: enough }).score, 2)
})

check('catalyst: recent keyword 2, recent plain 1, stale 0', () => {
  const now = Date.parse('2026-12-04T12:00:00Z')
  assert.equal(scoreCatalyst({ announcements: [{ date: '2026-12-01', title: '预增公告' }], now }).score, 2)
  assert.equal(scoreCatalyst({ announcements: [{ date: '2026-12-01', title: '董事会决议' }], now }).score, 1)
  assert.equal(scoreCatalyst({ announcements: [{ date: '2026-11-01', title: '预增公告' }], now }).score, 0)
})

check('performance: strong 2, flat 1, weak 0', () => {
  assert.equal(scorePerformance({ revenueYoy: 20, profitYoy: 25, roe: 15 }).score, 2)
  assert.equal(scorePerformance({ revenueYoy: -5, profitYoy: 3, roe: 9 }).score, 1)
  assert.equal(scorePerformance({ revenueYoy: -20, profitYoy: -30, roe: 2 }).score, 0)
})

check('global: both up 2, one side 1, both down 0', () => {
  const up = [{ code: 'DJIA', changePct: 1 }, { code: 'NDX', changePct: 1 }, { code: 'SPX', changePct: 1 }, { code: 'HSI', changePct: 1 }]
  assert.equal(scoreGlobal({ indices: up }).score, 2)
  assert.equal(scoreGlobal({ indices: up.map((item) => (item.code === 'HSI' ? { ...item, changePct: -1 } : item)) }).score, 1)
  assert.equal(scoreGlobal({ indices: up.map((item) => ({ ...item, changePct: -1 })) }).score, 0)
})

/* ---------- credential locality ---------- */

check('publicSettings never carries the token', () => {
  const settings = resolveSettings({ provider: 'tushare', tushareToken: 'SECRET-TOKEN-1234567890' })
  assert.equal(settings.token, 'SECRET-TOKEN-1234567890')
  const published = publicSettings(settings)
  assert.equal(JSON.stringify(published).includes('SECRET-TOKEN'), false)
  assert.equal(published.token, undefined)
  assert.equal(published.tokenConfigured, true)
})

/* ---------- end-to-end scan against a stub market ---------- */

const NOW = Date.parse('2026-12-04T12:00:00Z')

function reply(value) {
  return { ok: true, status: 200, json: async () => value }
}

function stubFetch(url) {
  const text = String(url)
  if (text.includes('getHQNodeData')) {
    const base = [
      { code: '600519', name: '贵州茅台', trade: '1600', changepercent: '2.5', amount: '9e9', turnoverratio: '1.1', per: '30', pb: '8' },
      { code: '000001', name: '平安银行', trade: '12.5', changepercent: '1.2', amount: '5e9', turnoverratio: '2.0', per: '5', pb: '0.6' },
      { code: '300750', name: '宁德时代', trade: '250', changepercent: '5.0', amount: '8e9', turnoverratio: '3.0', per: '40', pb: '9' },
      { code: '688981', name: '中芯国际', trade: '90', changepercent: '4.0', amount: '7e9', turnoverratio: '2.5', per: '60', pb: '4' },
      { code: '301236', name: '软通动力', trade: '40', changepercent: '3.0', amount: '3e9', turnoverratio: '4.0', per: '50', pb: '3' },
      { code: '689009', name: '九号公司', trade: '50', changepercent: '2.0', amount: '2e9', turnoverratio: '2.2', per: '35', pb: '5' },
      { code: '430047', name: '诺思兰德', trade: '10', changepercent: '1.0', amount: '1e8', turnoverratio: '1.0', per: '0', pb: '2' },
    ]
    return reply(base)
  }
  if (text.includes('MoneyFlow.ssl_qsfx_lscjfb')) {
    // Sina answers newest-first: 2026-12-03 is 3e8 super + 1e8 large = 4e8 main.
    return reply([
      { opendate: '2026-12-03', trade: '10.9', netamount: '600000000', r0_net: '300000000', r1_net: '100000000', r2_net: '100000000', r3_net: '100000000' },
      { opendate: '2026-12-02', trade: '10.6', netamount: '300000000', r0_net: '200000000', r1_net: '50000000', r2_net: '30000000', r3_net: '20000000' },
      { opendate: '2026-12-01', trade: '10.3', netamount: '200000000', r0_net: '100000000', r1_net: '50000000', r2_net: '30000000', r3_net: '20000000' },
    ])
  }
  if (text.includes('kline/get')) {
    const bars = Array.from({ length: 70 }, (_, i) => {
      const close = 10 + i * 0.1
      const high = Number((close + 0.2).toFixed(2)); const low = Number((close - 0.2).toFixed(2));
      return `2026-10-${String((i % 28) + 1).padStart(2, '0')},${close},${close},${high},${low},100000,${close * 100000}`
    })
    return reply({ data: { klines: bars } })
  }
  if (text.includes('fflow')) {
    return reply({ data: { klines: ['2026-12-01,500000000', '2026-12-02,400000000', '2026-12-03,300000000'] } })
  }
  if (text.includes('np-anotice')) {
    return reply({ data: { list: [{ title: '关于回购公司股份的公告', notice_date: '2026-12-02 00:00:00', columns: [{ column_name: '重大事项' }] }] } })
  }
  if (text.includes('MAINFINADATA')) {
    return reply({ result: { data: [{ REPORT_DATE_NAME: '2026-09-30', TOTALOPERATEREVETZ: '18', PARENTNETPROFITTZ: '22', ROEJQ: '12' }] } })
  }
  if (text.includes('ulist.np')) {
    return reply({ data: { diff: [
      { f12: 'DJIA', f14: '道琼斯', f2: '45000', f3: '0.8' },
      { f12: 'NDX', f14: '纳斯达克100', f2: '21000', f3: '1.1' },
      { f12: 'SPX', f14: '标普500', f2: '6000', f3: '0.6' },
      { f12: 'HSI', f14: '恒生指数', f2: '20000', f3: '0.4' },
    ] } })
  }
  if (text.includes('qt.gtimg.cn')) {
    const fields = new Array(60).fill('0')
    fields[1] = '测试银行'; fields[3] = '12.34'; fields[5] = '12.10'; fields[32] = '1.5'; fields[37] = '12345'; fields[38] = '1.2'; fields[39] = '6'; fields[46] = '0.8'
    const bytes = new TextEncoder().encode(`v_sh600000="${fields.join('~')}"`)
    return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer }
  }
  throw new Error(`unexpected url: ${text}`)
}

const settings = resolveSettings({ provider: 'eastmoney', maxCandidates: 10, limit: 5 })
const result = await scan({ settings, fetchImpl: stubFetch, now: NOW, limit: 5 })

check('scan returns only main-board candidates', () => {
  assert.ok(result.candidates.length > 0)
  for (const candidate of result.candidates) {
    assert.equal(isMainBoard(candidate.code), true, candidate.code)
  }
  assert.deepEqual(
    result.candidates.map((candidate) => candidate.code).sort(),
    ['000001', '600519'],
  )
})

check('counts prove the exclusion happened server-side', () => {
  assert.equal(result.counts.main_board, 2)
  assert.deepEqual(result.counts.excluded_boards, { growth: 2, star: 2 })
  assert.equal(result.market, 'main_board')
})

check('each candidate carries five 0-2 dimension scores and a 0-10 total', () => {
  for (const candidate of result.candidates) {
    const parts = Object.values(candidate.scores)
    assert.equal(parts.length, 5)
    for (const part of parts) {
      assert.ok(part >= 0 && part <= 2, `dimension ${part}`)
    }
    // Weighted sum (one decimal), then vetoes; never outside 0–10.
    assert.equal(candidate.score_total, Math.round(candidate.score_total * 10) / 10, `total ${candidate.score_total}`)
    assert.ok(candidate.score_total >= 0 && candidate.score_total <= 10, `total ${candidate.score_total}`)
    assert.equal(typeof candidate.weighted_score, 'number')
    assert.ok(Array.isArray(candidate.penalties))
    assert.ok(candidate.tier === 'open' || candidate.tier === 'wait' || candidate.tier === 'weak',
      `a listed candidate is never below the floor: ${candidate.tier}`)
    assert.equal(typeof candidate.composite_z, 'number')
    assert.ok(Array.isArray(candidate.events))
    for (const key of ['capital', 'trend', 'catalyst', 'performance', 'global']) {
      assert.equal(typeof candidate.reasons[key], 'string')
    }
    for (const key of ['capital', 'trend', 'performance', 'volatility']) {
      assert.equal(typeof candidate.evidence[key], 'string')
    }
  }
  const scores = result.candidates.map((candidate) => candidate.score_total)
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a))
})

check('score_total is absolute: the pool percentile only tilts it by ±0.5', () => {
  // 这一条盯着 0.31.0 之前的坑：当时 total 取的是池内百分位，池子一小
  // 后半段的票必然掉到 5 分以下、整行消失。现在 total 必须贴着五维绝对分走。
  for (const candidate of result.candidates) {
    const absolute = Object.entries(candidate.scores)
      .reduce((acc, [key, value]) => acc + value * DIMENSION_WEIGHTS[key], 0) * 5
    assert.ok(
      Math.abs(candidate.weighted_score - absolute) < 1e-6,
      `weighted_score ${candidate.weighted_score} vs ${absolute}`,
    )
    // ±0.5 的因子微调 + 外盘 0 分的 −1，除此以外分数不该再被池子大小改写。
    assert.ok(
      Math.abs(candidate.score_total - candidate.weighted_score) <= 1.5,
      `total ${candidate.score_total} drifts from absolute ${candidate.weighted_score}`,
    )
    assert.equal(typeof candidate.relative_heat, 'number')
    assert.ok(candidate.relative_heat >= 0 && candidate.relative_heat <= 100, `heat ${candidate.relative_heat}`)
  }
})

check('a two-stock pool still lists the weaker name instead of cutting it at the floor', () => {
  // 000001 各项都弱于 600519；按池内百分位它必然是 0 分位，按绝对分它该照常入列。
  const codes = result.candidates.map((candidate) => candidate.code)
  assert.ok(codes.includes('000001'), `000001 dropped: ${codes.join(',')}`)
  const weak = result.candidates.find((candidate) => candidate.code === '000001')
  assert.ok(weak.score_total >= 5, `000001 total ${weak.score_total}`)
})

check('capital comes from the free Sina flow endpoint, not a blocked one', () => {
  // With the Sina stub in place the capital dimension must see real 主力净流入,
  // and no enrichment warning may report 资金流接口不可用.
  for (const candidate of result.candidates) {
    assert.ok(!candidate.reasons.capital.includes('资金数据缺失'), candidate.reasons.capital)
  }
  assert.ok(!result.warnings.some((line) => line.includes('资金流接口不可用')), JSON.stringify(result.warnings))
})

check('the trend and capital reasons speak the same language as their scores', () => {
  // 绝对分改造把 trend/capital 换成了规则函数，理由若仍抄因子模型的原始值，
  // 就会出现「趋势 2 分、理由写着距高点 −45%」。这条盯住两者同源。
  for (const candidate of result.candidates) {
    assert.match(candidate.reasons.trend, /多头排列|站在 MA20 上方|跌破 MA20|日线不足 21 根/,
      `trend ${candidate.scores.trend}: ${candidate.reasons.trend}`)
    assert.match(candidate.reasons.capital, /主力净流入占成交额|资金数据缺失/,
      `capital ${candidate.scores.capital}: ${candidate.reasons.capital}`)
    // 满分维度不该出现在「没给分」的风险清单里。
    if (candidate.scores.trend === 2) {
      assert.ok(!candidate.detail.risk.some((line) => line.startsWith('趋势没给分')), candidate.detail.risk.join('|'))
    }
  }
})

check('each candidate explains its opportunity and its risk', () => {
  for (const candidate of result.candidates) {
    assert.ok(candidate.detail && typeof candidate.detail === 'object')
    assert.ok(candidate.detail.opportunity.length > 0)
    assert.ok(candidate.detail.risk.length > 0)
    for (const line of [...candidate.detail.opportunity, ...candidate.detail.risk]) {
      assert.equal(typeof line, 'string')
      assert.ok(line.length > 4)
    }
    assert.ok(candidate.detail.opportunity.length <= 5)
    assert.ok(candidate.detail.risk.length <= 4)
  }
})

check('every candidate carries the same verdict table the page paints', () => {
  const allowed = ['open', 'add', 'hold', 'watch', 'wait', 'weak', 'reduce', 'close']
  for (const candidate of result.candidates) {
    assert.ok(allowed.includes(candidate.action), `unknown action ${candidate.action}`)
    assert.equal(typeof candidate.action_label, 'string')
    assert.ok(candidate.action_label.length > 0)
    assert.ok(['brand', 'secondary', 'warn', 'loss'].includes(candidate.action_tone))
    assert.equal(typeof candidate.action_confidence, 'number')
    assert.equal(typeof candidate.action_reason, 'string')
  }
})

check('the tier table follows the published thresholds', () => {
  const levels = { trial: 98, add2: 93, stop: 94 }
  const open = tierFor({ total: 8.2, scores: { capital: 1.5, global: 1 }, levels })
  assert.equal(open.action, 'open')
  assert.match(open.trigger, /试仓/)
  // 8+ but capital below 1 or a weak tape must not become a buy.
  assert.equal(tierFor({ total: 8.5, scores: { capital: 0.5, global: 1 }, levels }).action, 'wait')
  assert.equal(tierFor({ total: 8.5, scores: { capital: 1.5, global: 0 }, levels }).action, 'wait')
  assert.equal(tierFor({ total: 7.1, scores: { capital: 1, global: 1 }, levels }).action, 'wait')
  assert.equal(tierFor({ total: 5.4, scores: { capital: 1, global: 1 }, levels }).action, 'weak')
  assert.equal(tierFor({ total: 4.9, scores: { capital: 1, global: 1 }, levels }).action, 'drop')
  // The weights add up to exactly 1 before the ×5.
  const sum = Object.values(DIMENSION_WEIGHTS).reduce((acc, value) => acc + value, 0)
  assert.ok(Math.abs(sum - 1) < 1e-9, `weights sum ${sum}`)
})

check('factor weights are reported and default to equal', () => {
  assert.equal(result.factor_weights.source, 'equal')
  assert.equal(result.factor_weights.computed_at, null)
  assert.equal(typeof result.factor_weights.weights.ret20, 'number')
  assert.match(result.scoring.method, /中性化/)
})

check('stub run leaks no credential and reports eastmoney needs none', () => {
  assert.equal(JSON.stringify(result).includes('SECRET'), false)
  assert.equal(result.provider, 'eastmoney')
  assert.equal(result.credential, '不需要')
})

const tushareSettings = resolveSettings({ provider: 'tushare' })
let tushareError = null
try {
  const withoutToken = await scan({ settings: tushareSettings, fetchImpl: stubFetch, now: NOW })
  tushareError = new Error('expected scan to fail without a token')
  void withoutToken
} catch (error) {
  tushareError = error
}
check('tushare mode refuses to invent a credential', () => {
  assert.ok(tushareError !== null)
  assert.match(String(tushareError.message), /凭证|token/i)
  assert.equal(String(tushareError.message).includes('SECRET'), false)
})

const heldSettings = resolveSettings({ provider: 'eastmoney', maxCandidates: 20 })
const heldOnly = await scan({
  settings: heldSettings,
  fetchImpl: stubFetch,
  now: NOW,
  holdings: [{ code: '600519', price: 1550, quantity: 200 }],
  excludeHeld: true,
})
check('excludeHeld drops codes already held and counts them', () => {
  assert.equal(heldOnly.exclude_held, true)
  assert.equal(heldOnly.counts.held_hidden, 1)
  assert.equal(heldOnly.candidates.some((row) => row.code === '600519'), false)
})

const outsideHeld = await scan({
  settings: heldSettings,
  fetchImpl: stubFetch,
  now: NOW,
  holdings: [{ code: '600000', price: 12 }],
  limit: 3,
})
check('a held stock off the ranking boards still reaches the list', () => {
  const row = outsideHeld.candidates.find((candidate) => candidate.code === '600000')
  assert.ok(row !== undefined, 'held 600000 was dropped from the candidates')
  assert.equal(row.held, true)
  assert.equal(row.price, 12.34)
  // Positions take the first slots even under a tight limit.
  assert.ok(outsideHeld.candidates.length <= 3, `candidates ${outsideHeld.candidates.length}`)
})

check('levels carry anchors, ATR and a sizing hint', () => {
  const row = result.candidates[0]
  for (const key of ['trial', 'add1', 'add2', 'reduce', 'stop']) {
    assert.equal(typeof row.level_anchors[key], 'string')
    assert.ok(row.level_anchors[key].length > 3)
  }
  assert.ok(row.atr_pct === null || typeof row.atr_pct === 'number')
  assert.equal(typeof row.sizing.note, 'string')
  assert.equal(typeof row.distance_note, 'string')
  assert.ok(['ok', 'too_close', 'too_far', 'unknown'].includes(row.distance_code))
})

check('universe hygiene rejects ST, new listings, one-word boards and hot runners', () => {
  assert.equal(rejectionFor({ name: 'ST 中天', structure: { count: 90, ret20: 5 }, amount: 5e8 }), 'ST／退市风险')
  assert.equal(rejectionFor({ name: '平安银行', structure: { count: 30, ret20: 5 }, amount: 5e8 }), '上市不足 60 日')
  assert.equal(rejectionFor({ name: '平安银行', structure: { count: 90, oneWord: true, ret20: 5 }, amount: 5e8 }), '一字板')
  assert.equal(rejectionFor({ name: '平安银行', structure: { count: 90, ret20: 72 }, amount: 5e8 }), '近 20 日涨幅超过 60%')
  assert.equal(rejectionFor({ name: '平安银行', structure: { count: 90, ret20: 5 }, amount: 1.2e8 }), '成交额不足 2 亿')
  assert.equal(rejectionFor({ name: '平安银行', structure: { count: 90, ret20: 5 }, amount: 5e8 }), null)
  assert.equal(rejectionFor({ name: '平安银行', structure: { count: 5 }, amount: 1e6, held: true }), null)
})

check('every row carries a status and a data-quality flag', () => {
  for (const row of result.candidates) {
    assert.ok(['待触发', '已回踩', '已突破', '已止损', '已止盈', '持仓中'].includes(row.status), row.status)
    assert.ok(['正常', '存疑'].includes(row.data_quality))
  }
  assert.equal(typeof result.counts.rejected_universe, 'number')
})

console.log(`\nscan smoke: ${checks} checks, ${failed} failed`)
if (failed > 0) process.exitCode = 1
