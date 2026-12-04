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

export const ACTIONS = {
  open: { label: '建仓', tone: 'brand' },
  add: { label: '加仓', tone: 'brand' },
  hold: { label: '持有观察', tone: 'secondary' },
  watch: { label: '观察', tone: 'secondary' },
  reduce: { label: '减仓', tone: 'warn' },
  close: { label: '清仓', tone: 'loss' },
}

function actionLabel(action) {
  return ACTIONS[action]?.label ?? action
}

/**
 * Rule table, ordered from most urgent to most opportunistic. The first rule
 * that fires wins; every rule returns the sentences that justify it.
 *
 * @param {{
 *   scores: {capital:number,trend:number,catalyst:number,performance:number,global:number},
 *   reasons: Record<string,string>,
 *   total: number,
 *   price: number,
 *   changePct: number,
 *   levels: {add1:number,add2:number,reduce:number,stop:number},
 *   position: null | {price:number, quantity:number, last_price:number, pnl:number, pnl_pct:number},
 * }} input
 * @returns {{action:string, confidence:number, oneLiner:string, reasons:string[], risks:string[]}}
 */
export function decideAction(input) {
  const { scores, reasons, total, price, levels, position } = input
  const pnlPct = Number(position?.pnl_pct ?? 0)
  const cost = Number(position?.price ?? 0)
  const stop = position ? stopPrice(position) : levels.stop
  const distanceToStop = position ? stopDistancePct({ ...position, last_price: price }) : 0
  const belowStop = position !== null && price <= stop
  const reasonsOut = []
  const risks = []

  const dimText = (key) => `${key} ${scores[key]}/2：${reasons[key]}`
  const pushDims = () => {
    for (const key of ['trend', 'capital', 'catalyst', 'performance']) {
      if (scores[key] === 2) reasonsOut.push(dimText(key))
    }
    if (reasonsOut.length === 0) {
      for (const key of ['trend', 'capital']) reasonsOut.push(dimText(key))
    }
  }

  const stopRisk = position
    ? `跌破 ${stop.toFixed(2)}（成本 × 0.93，较现价 −${round(100 - (stop / price) * 100)}%）就该按纪律离场`
    : `跌破 ${stop.toFixed(2)} 说明这波判断错了，别扛单`

  if (belowStop) {
    return {
      action: 'close',
      confidence: 0.9,
      oneLiner: `现价 ${price.toFixed(2)} 已在止损价 ${stop.toFixed(2)} 之下，规则优先于情绪。`,
      reasons: [
        `成本 ${cost.toFixed(2)}、浮亏 ${pnlPct.toFixed(2)}%，只剩纪律能保护本金`,
        `止损位 ${stop.toFixed(2)} 是建仓时就定好的，跌破即离场，不因为“再等等”而改`,
        `技术面 ${scores.trend}/2、资金面 ${scores.capital}/2，都没有支持继续持有的证据`,
      ],
      risks: ['若清仓后快速反弹，会错过修复行情；但那是新的一笔决策，不该用旧仓位去赌', stopRisk],
    }
  }

  if (position && pnlPct <= -5 && (scores.trend === 0 || scores.capital === 0)) {
    return {
      action: 'close',
      confidence: 0.75,
      oneLiner: `浮亏 ${pnlPct.toFixed(2)}%，${scores.trend === 0 ? '趋势' : '资金'}已经掉分，继续持有的理由不足。`,
      reasons: [
        dimText('trend'),
        dimText('capital'),
        `距离止损 ${levels.stop.toFixed(2)} 还有 ${distanceToStop.toFixed(2)}%，越拖机会成本越高`,
      ],
      risks: [stopRisk, '清仓价要按实际成交价记账，别用理想价'],
    }
  }

  if (position && total <= 3) {
    return {
      action: 'close',
      confidence: 0.65,
      oneLiner: `五维合计只有 ${total}/10，没有任何一项给出强信号。`,
      reasons: ['趋势、资金、催化、业绩全都平庸，持有它只是在占用仓位'],
      risks: ['若后续出现利好，重新按候选重新评估即可，成本是重新买入'],
    }
  }

  if (position && scores.trend === 0 && scores.capital === 0) {
    return {
      action: 'reduce',
      confidence: 0.6,
      oneLiner: '趋势和资金同时掉到 0 分，先减一半，保留观察资格。',
      reasons: [dimText('trend'), dimText('capital'), `减仓价参考 ${levels.reduce.toFixed(2)}（+10%）`],
      risks: [stopRisk],
    }
  }

  if (position && total >= 7 && scores.trend === 2 && scores.capital >= 2) {
    pushDims()
    return {
      action: 'add',
      confidence: total >= 9 ? 0.8 : 0.7,
      oneLiner: `趋势满分、资金转正、合计 ${total}/10，回踩就是加仓机会。`,
      reasons: [
        ...reasonsOut,
        `现价 ${price.toFixed(2)}，第一档加仓 ${levels.add1.toFixed(2)}（−4%）、第二档 ${levels.add2.toFixed(2)}（−7%）`,
        `浮盈 ${pnlPct.toFixed(2)}%，加仓后止损仍放在 ${levels.stop.toFixed(2)}`,
      ],
      risks: [
        stopRisk,
        '加仓只加一次计划内的量，不要因为当天涨得猛就追高',
      ],
    }
  }

  if (!position && total >= 7 && scores.trend === 2 && scores.capital >= 2) {
    pushDims()
    return {
      action: 'open',
      confidence: total >= 9 ? 0.8 : 0.7,
      oneLiner: `五维合计 ${total}/10，趋势满分，可以先用试仓仓位建仓。`,
      reasons: [...reasonsOut, `试仓价 ${levels.add1.toFixed(2)} 附近，止损 ${levels.stop.toFixed(2)}`],
      risks: [stopRisk, '建仓只用试仓仓位，等趋势延续再加'],
    }
  }

  if (position && total <= 5 && pnlPct >= 10) {
    return {
      action: 'reduce',
      confidence: 0.55,
      oneLiner: `浮盈 ${pnlPct.toFixed(2)}% 但五维只有 ${total}/10，先落袋一部分。`,
      reasons: [
        `盈利已经跑在评分前面，参考减仓价 ${levels.reduce.toFixed(2)}`,
        dimText('trend'),
      ],
      risks: ['若趋势重新走强，可用更小仓位再接回，别一次性把盈利压回去'],
    }
  }

  if (position && total >= 6) {
    pushDims()
    return {
      action: 'hold',
      confidence: 0.5,
      oneLiner: `${total}/10，趋势仍在，但还没有强到值得加仓，继续持有并盯住止损。`,
      reasons: [...reasonsOut, `止损 ${levels.stop.toFixed(2)}，跌破就走`],
      risks: [stopRisk],
    }
  }

  return {
    action: position ? 'watch' : 'watch',
    confidence: 0.4,
    oneLiner: `合计 ${total}/10，信号不足，先放进观察池，不动仓位。`,
    reasons: [
      dimText('trend'),
      dimText('capital'),
      `等趋势回到 MA20 上方、主力资金转正再考虑${position ? '加仓' : '建仓'}`,
    ],
    risks: [stopRisk],
  }
}

/**
 * Collect live data for one code and decide what to do with it.
 *
 * @param {{
 *   code: string,
 *   position?: null | object,
 *   settings: object,
 *   now?: number,
 *   quoteFetcher?: (code: string, options?: object) => Promise<object>,
 * }} options
 */
/**
 * A-share "做T" plan: keep the base position, trade only a slice around the
 * recent daily range. Prices come from the same live quote and klines the
 * verdict used, so the ladder cannot contradict the advice above it.
 */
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

  const holding = position === null
    ? null
    : {
      price: round(position.price, 4),
      quantity: position.quantity,
      last_price: price,
      pnl: round((price - position.price) * position.quantity),
      pnl_pct: position.price > 0 ? round(((price - position.price) / position.price) * 100) : 0,
      stop: stopPrice(position),
      stop_distance_pct: stopDistancePct({ ...position, last_price: price }),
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
    position: holding,
    verdict: { ...verdict, action_label: actionLabel(verdict.action) },
    detail,
    tPlan,
    warnings,
    updated_at: new Date(now).toISOString(),
  }
}
