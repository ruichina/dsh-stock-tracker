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
import { readStructure } from './levels.js'

import { ACTIONS, actionLabel, decideAction } from './decide.js'

export { ACTIONS, actionLabel, decideAction }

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

export async function analyzeStock(options) {
  const { code, position = null, settings } = options
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const timeoutMs = Number.isFinite(settings?.timeoutMs) ? settings.timeoutMs : 9000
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
