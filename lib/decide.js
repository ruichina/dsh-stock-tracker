/**
 * Shared verdict rule table.
 *
 * Both the scanner (recommend tab badges) and the analyzer (position detail)
 * must produce the same 建仓/加仓/持有/减仓/清仓 label for the same numbers, so
 * the rules live here and nobody re-implements them downstream.
 */
import { round, stopDistancePct, stopPrice } from './ledger.js'

export const ACTIONS = {
  open: { label: '建仓', tone: 'brand' },
  add: { label: '加仓', tone: 'brand' },
  hold: { label: '持有观察', tone: 'secondary' },
  watch: { label: '观察', tone: 'secondary' },
  wait: { label: '观察待回踩', tone: 'secondary' },
  weak: { label: '弱观察', tone: 'secondary' },
  reduce: { label: '减仓', tone: 'warn' },
  close: { label: '清仓', tone: 'loss' },
}

export function actionLabel(action) {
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

  // Scores are now cross-sectional percentiles, so a "full" dimension is often
  // 1.8 rather than exactly 2. Grade on the total and require a decent trend so
  // a 7/10 driven purely by a rebound notice cannot trigger 建仓.
  if (!position && total >= 7 && scores.trend >= 1.5) {
    pushDims()
    return {
      action: 'open',
      confidence: total >= 9 ? 0.8 : 0.7,
      oneLiner: `五维合计 ${total}/10，趋势占优，可以先用试仓仓位建仓。`,
      reasons: [...reasonsOut, `试仓价 ${levels.add1.toFixed(2)} 附近，止损 ${levels.stop.toFixed(2)}`],
      risks: [stopRisk, '建仓只用试仓仓位，等趋势延续再加'],
    }
  }

  if (!position && total >= 6) {
    return {
      action: 'watch',
      confidence: 0.5,
      oneLiner: `合计 ${total}/10，趋势还没站稳，先观察，等回踩 ${levels.trial.toFixed(2)} 再决定。`,
      reasons: [dimText('trend'), dimText('capital'), `回踩到试仓价 ${levels.trial.toFixed(2)} 且资金转正再建仓`],
      risks: [stopRisk],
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
