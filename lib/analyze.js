/**
 * Turn the live picture of one stock into a verdict a holder can act on:
 * 加仓 / 持有观察 / 观察 / 减仓 / 清仓 — and 建仓 when nothing is held yet.
 *
 * Everything here is rule-based on purpose. The page shows the same numbers the
 * agent would get, and every verdict carries the evidence that produced it, so
 * "加仓" is never a bare opinion.
 */
import { fetchQuote } from './quotes.js'
import {
  describeCandidate,
  fetchEastmoneyEnrichment,
  fetchGlobal,
  fetchTushareEnrichment,
  levelsFor,
  scoreCapital,
  scoreCatalyst,
  scoreGlobal,
  scorePerformance,
  scoreTrend,
} from './scan.js'
import { round, stopDistancePct, stopPrice } from './ledger.js'
import { buildLadder, readStructure } from './levels.js'
import { cacheTtlMs, through } from './cache.js'
import { dailyKlines } from './scan.js'

import { ACTIONS, actionLabel, decideAction } from './decide.js'

export { ACTIONS, actionLabel, decideAction }

/**
 * 做 T 的可行性：纯函数，输入现价、近 5 日平均振幅与清仓价，输出结论和理由。
 * 规则不依赖网络，所以能单独测：振幅不够时 T 出去的价差不够付手续费与滑点；
 * 现价已经在清仓区时，先按纪律处理仓位，不是做 T 的时候。
 */
export function assessT({ price, swingPct, clearPrice }) {
  const swing = round(Number(swingPct) || 0)
  const blockers = []
  if (!(Number(price) > 0)) blockers.push('没有可用现价，算不出做 T 的价位')
  if (swing < 2) {
    blockers.push(`近 5 日平均振幅只有 ${swing}%，日内价差不够覆盖手续费与滑点`)
  }
  if (Number(clearPrice) > 0 && Number(price) > 0 && Number(price) <= Number(clearPrice)) {
    blockers.push(`现价 ${Number(price).toFixed(2)} 已在清仓区（${Number(clearPrice).toFixed(2)}）里，先按纪律处理仓位`)
  }
  if (blockers.length > 0) {
    return { suitable: false, swing_pct: swing, reason: blockers[0] }
  }
  const half = swing / 2
  return {
    suitable: true,
    swing_pct: swing,
    reason: `近 5 日平均振幅 ${swing}%：高抛参考 ${round(Number(price) * (1 + half / 100))}，`
      + `回补参考 ${round(Number(price) * (1 - half / 100))}；只用底仓的 1/3 做 T`,
  }
}

export function buildTPlan({ price, klines, position }) {
  if (!Number.isFinite(price) || price <= 0) return null
  const recent = Array.isArray(klines) ? klines.slice(-5) : []
  const amplitudes = recent
    .filter((bar) => Number.isFinite(bar?.high) && Number.isFinite(bar?.low) && bar.close > 0 && bar.high >= bar.low)
    .map((bar) => ((bar.high - bar.low) / bar.close) * 100)
  const amplitude = amplitudes.length > 0
    ? amplitudes.reduce((sum, value) => sum + value, 0) / amplitudes.length
    : 2.5
  const swing = round(Math.min(Math.max(amplitude, 1.2), 6))
  const half = swing / 2
  const sell = round(price * (1 + half / 100))
  const buy = round(price * (1 - half / 100))
  const stop = Number(position?.stop) > 0 ? round(position.stop) : round(price * 0.93)
  const cost = Number(position?.price) > 0 ? round(position.price) : null
  const basis = [
    `近 5 日平均振幅 ${swing}%，做 T 只吃日内这一截，别指望它替代判断方向`,
    `现价 ${round(price).toFixed(2)} 上方 ${sell.toFixed(2)} 是减 T 的价位，下方 ${buy.toFixed(2)} 是回补的价位`,
  ]
  if (cost !== null) basis.push(`成本 ${cost.toFixed(2)}，做 T 只降成本、不改仓位；收盘跌破 ${stop.toFixed(2)} 就按纪律清仓，不做 T`)
  else basis.push(`收盘跌破 ${stop.toFixed(2)} 就不做 T，直接按止损处理`)
  return {
    sell_price: sell,
    buy_price: buy,
    swing_pct: swing,
    size_hint: '只用底仓的 1/3 做 T，T 出去的那部分当天或次日回补，底仓不动',
    basis,
    warning: '若价格直接突破高抛价不回头，T 出去的部分可能接不回：那只是少赚，不会伤到本金；真正要防的是跌破止损还继续扛。',
  }
}

/**
 * Two stops, because they answer different questions:
 *   hard  — where the trade is wrong no matter what (cost − 7%)
 *   trail — where the trade stops being worth holding (profit locked in)
 * The effective stop is the tightest of the two plus 2×ATR, never above −1%.
 */
export function buildStopPlan({ price, position, structure }) {
  const hard = stopPrice(position)
  const pnlPct = position?.price > 0 ? ((price - position.price) / position.price) * 100 : 0
  const atr = Number.isFinite(structure?.atr) ? structure.atr : null
  const atrStop = atr !== null ? price - 2 * atr : null
  let trailing = 0
  let rule = '持仓未盈利：按成本价下方 7% 的硬止损执行'
  if (pnlPct >= 10) {
    const ma10 = Number.isFinite(structure?.ma10) ? structure.ma10 : 0
    const anchor = Math.max(position.price, ma10)
    trailing = anchor
    rule = `浮盈 ${round(pnlPct)}%，止损上移到 ${ma10 > position.price ? 'MA10 / 成本线孰高' : '成本线'}`
  } else if (pnlPct >= 5) {
    trailing = position.price
    rule = `浮盈 ${round(pnlPct)}%，止损上移到成本线`
  }
  // ATR only decides where a *new* position gets its stop (see levels.js); for an
  // open position it must never loosen or tighten the hard/trailing rules.
  const chosen = [hard, trailing].filter((value) => Number.isFinite(value) && value > 0)
  const effective = Math.min(price * 0.99, Math.max(...chosen))
  return {
    hard: round(hard),
    atr_stop: atrStop === null ? null : round(atrStop),
    trailing: trailing > 0 ? round(trailing) : null,
    effective: round(effective),
    rule,
  }
}

/**
 * The three prices a holder actually acts on, for the positions table:
 * - 建仓价 `trial`   — 回踩均线支撑的试仓价：清仓之后想重新上车，按这个价买回；
 * - 加仓价 `add1`    — 回踩试仓价不破后的加仓档（低于试仓价，等回踩确认）；
 * - 清仓价 `clear`   — 先触发的离场线：结构止损（平台下沿 / 2×ATR）与成本×0.93
 *   取较高者，跌破就该清仓，不再补仓摊薄。
 *
 * Only a quote + daily bars are fetched (no flows/announcements), and the
 * result is cached for a few minutes so the page's list call is cheap.
 *
 * @param {string} code six-digit code
 * @param {{ cost?: number, timeoutMs?: number, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<object>}
 */
export async function positionPlan(code, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 10000
  const fetchImpl = options.fetchImpl
  const ttl = Math.min(cacheTtlMs(), 5 * 60 * 1000)
  const base = await through(`plan:${code}`, ttl, async () => {
    let price = 0
    let warning = null
    try {
      const quote = await fetchQuote(code, { timeoutMs })
      price = round(Number(quote?.price) || 0)
    } catch (error) {
      warning = `实时行情获取失败：${error instanceof Error ? error.message : String(error)}`
    }
    const klines = await dailyKlines(code, { timeoutMs, fetchImpl })
    const structure = readStructure(klines)
    const used = price > 0 ? price : round(Number(klines.at(-1)?.close) || 0)
    const ladder = buildLadder(used, structure)
    // 近 5 日平均振幅：既是做 T 的价差来源，也是「适不适合做 T」的唯一判据。
    const swings = klines.slice(-5)
      .filter((bar) => Number.isFinite(bar?.high) && Number.isFinite(bar?.low)
        && Number(bar.close) > 0 && bar.high >= bar.low)
      .map((bar) => ((bar.high - bar.low) / bar.close) * 100)
    const swingPct = round(Math.min(Math.max(
      swings.length > 0 ? swings.reduce((sum, value) => sum + value, 0) / swings.length : 2.5,
      1.2,
    ), 6))
    return {
      price: used,
      swing_pct: swingPct,
      levels: ladder.levels,
      anchors: ladder.anchors,
      sanity: ladder.sanity,
      warning,
    }
  })
  const cost = Number(options.cost) || 0
  const costStop = cost > 0 ? stopPrice({ price: cost }) : null
  // Whichever line is hit first wins: the structure stop or the hard cost line.
  const clearPrice = costStop === null
    ? base.levels.stop
    : round(Math.max(costStop, base.levels.stop))
  // 做 T 的前提是「有持仓 + 日内振幅够大 + 不在清仓区」，规则在 assessT 里。
  const t = assessT({ price: base.price, swingPct: base.swing_pct, clearPrice })
  return {
    code,
    price: base.price,
    swing_pct: base.swing_pct,
    t,
    trial: base.levels.trial,
    add1: base.levels.add1,
    add2: base.levels.add2,
    reduce: base.levels.reduce,
    structure_stop: base.levels.stop,
    cost_stop: costStop,
    clear_price: clearPrice,
    anchors: base.anchors,
    sanity: base.sanity,
    warning: base.warning,
  }
}

export async function analyzeStock(options) {
  const { code, position = null, settings } = options
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const timeoutMs = Number.isFinite(settings?.timeoutMs) ? settings.timeoutMs : 10000
  const quoteFetcher = typeof options.quoteFetcher === 'function' ? options.quoteFetcher : fetchQuote
  const deps = { timeoutMs, fetchImpl: options.fetchImpl, now }

  const warnings = []
  let quote = null
  try {
    quote = await quoteFetcher(code, { timeoutMs })
  } catch (error) {
    warnings.push(`实时行情获取失败：${error instanceof Error ? error.message : String(error)}`)
  }
  const price = round(Number(quote?.price ?? position?.last_price ?? position?.price ?? 0))

  let global = null
  try {
    global = await fetchGlobal(deps)
  } catch (error) {
    warnings.push(`外盘快照失败：${error instanceof Error ? error.message : String(error)}`)
  }
  const globalScore = scoreGlobal({ indices: global ?? [] })

  let enrichment = { klines: [], flows: [], anns: [], financial: null }
  try {
    enrichment = settings?.provider === 'tushare'
      ? await fetchTushareEnrichment(code, {
        timeoutMs,
        now,
        tushare: options.tushare,
      })
      : await fetchEastmoneyEnrichment(code, deps)
  } catch (error) {
    warnings.push(`扩展数据失败：${error instanceof Error ? error.message : String(error)}`)
  }
  for (const message of Array.isArray(enrichment.errors) ? enrichment.errors : []) {
    warnings.push(message)
  }

  const capital = scoreCapital({
    netInflows: enrichment.flows.map((bar) => bar.netAmount),
    amounts: enrichment.klines.slice(-5).map((bar) => bar.amount),
  })
  const trend = scoreTrend({ klines: enrichment.klines })
  const catalyst = scoreCatalyst({ announcements: enrichment.anns, now })
  const performance = scorePerformance(enrichment.financial)

  const scores = {
    capital: capital.score,
    trend: trend.score,
    catalyst: catalyst.score,
    performance: performance.score,
    global: globalScore.score,
  }
  const reasons = {
    capital: capital.reason,
    trend: trend.reason,
    catalyst: catalyst.reason,
    performance: performance.reason,
    global: globalScore.reason,
  }
  const total = scores.capital + scores.trend + scores.catalyst + scores.performance + scores.global

  const lastBar = enrichment.klines.at(-1)
  const previousBar = enrichment.klines.at(-2)
  const changePct = lastBar && previousBar && previousBar.close > 0
    ? round(((lastBar.close - previousBar.close) / previousBar.close) * 100)
    : 0
  const levels = levelsFor(price || position?.last_price || position?.price || 0)
  const structure = readStructure(enrichment.klines)
  const stopPlan = position === null ? null : buildStopPlan({ price, position, structure })

  const holding = position === null
    ? null
    : {
      price: round(position.price, 4),
      quantity: position.quantity,
      last_price: price,
      pnl: round((price - position.price) * position.quantity),
      pnl_pct: position.price > 0 ? round(((price - position.price) / position.price) * 100) : 0,
      stop: stopPlan.effective,
      stop_distance_pct: round(((price - stopPlan.effective) / price) * 100),
    }

  const tPlan = holding === null
    ? null
    : buildTPlan({ price, klines: enrichment.klines, position: holding })

  const verdict = decideAction({
    scores,
    reasons,
    total,
    price,
    changePct,
    levels,
    position: holding,
  })
  const detail = describeCandidate({
    scores,
    reasons,
    levels,
    price,
    changePct,
    turnoverRate: null,
    pe: null,
    scoreTotal: total,
    held: holding !== null,
    heldCost: holding?.price ?? 0,
    heldPnlPct: holding?.pnl_pct ?? 0,
  })

  return {
    code,
    name: quote?.name || position?.name || '',
    price,
    change_pct: changePct,
    quote_source: quote?.source ?? null,
    score_total: total,
    scores,
    reasons,
    levels: holding ? { ...levels, stop: holding.stop } : levels,
    stop_plan: stopPlan,
    position: holding,
    verdict: { ...verdict, action_label: actionLabel(verdict.action) },
    detail,
    tPlan,
    warnings,
    updated_at: new Date(now).toISOString(),
  }
}
