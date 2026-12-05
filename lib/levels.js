/**
 * Price ladder anchored on structure instead of fixed percentages.
 *
 * The earlier version multiplied the quote by 0.98 / 0.96 / 0.93 / 1.10, so a
 * low-volatility bank and a high-volatility semiconductor got the same plan and
 * the stop was always "about six percent". This module reads the daily bars and
 * derives every rung from something a trader can point at:
 *
 *   trial   nearest moving average or platform edge below the quote
 *   add1    the next support down
 *   add2    the deeper support (MA20 / platform floor)
 *   reduce  the nearest resistance above (20-day high), or a labelled fallback
 *   stop    the lower of the platform floor and 2×ATR, never wider than 14%
 *
 * Every rung travels with an `anchor` string, so the page and the model can say
 * "回踩 MA5 31.54" instead of "the trial price is 31.54".
 */

const ATR_PERIOD = 14
const PLATFORM_BARS = 20
const MAX_STOP_PCT = 14
const MIN_STOP_PCT = 4

function round(value, digits = 2) {
  if (!Number.isFinite(value)) return 0
  const scale = 10 ** digits
  return Math.round(value * scale) / scale
}

function average(values) {
  const usable = values.filter((value) => Number.isFinite(value))
  if (usable.length === 0) return null
  return usable.reduce((sum, value) => sum + value, 0) / usable.length
}

function bars(klines) {
  return (Array.isArray(klines) ? klines : [])
    .map((bar) => ({
      high: Number(bar?.high),
      low: Number(bar?.low),
      close: Number(bar?.close),
      volume: Number(bar?.volume),
    }))
    .filter((bar) => Number.isFinite(bar.close) && bar.close > 0)
}

/** True-range average over the last `ATR_PERIOD` bars, in price units. */
export function atrOf(list) {
  if (list.length < 2) return null
  const ranges = []
  for (let index = 1; index < list.length; index += 1) {
    const current = list[index]
    const previous = list[index - 1]
    const high = Number.isFinite(current.high) ? current.high : current.close
    const low = Number.isFinite(current.low) ? current.low : current.close
    const open = Math.abs(high - low)
    const gapUp = Math.abs(high - previous.close)
    const gapDown = Math.abs(low - previous.close)
    ranges.push(Math.max(open, gapUp, gapDown))
  }
  return average(ranges.slice(-ATR_PERIOD))
}

/**
 * Structural indicators every later calculation shares.
 * @param {Array<{high?: number, low?: number, close: number, volume?: number}>} klines
 */
export function readStructure(klines) {
  const list = bars(klines)
  const closes = list.map((bar) => bar.close)
  const last = closes.at(-1) ?? 0
  const window = list.slice(-PLATFORM_BARS)
  const atr = atrOf(list)
  const volumeRecent = average(closes.slice(-5).map((_, index) => list[list.length - 5 + index]?.volume))
  const volumeBase = average(window.map((bar) => bar.volume))
  return {
    count: closes.length,
    last,
    ma5: average(closes.slice(-5)),
    ma10: average(closes.slice(-10)),
    ma20: average(closes.slice(-20)),
    ma60: average(closes.slice(-60)),
    atr,
    atrPct: atr !== null && last > 0 ? round((atr / last) * 100, 2) : null,
    platformLow: window.length > 0 ? Math.min(...window.map((bar) => bar.low || bar.close)) : null,
    platformHigh: window.length > 0 ? Math.max(...window.map((bar) => bar.high || bar.close)) : null,
    ret20: closes.length > 20 ? round((last / closes[closes.length - 21] - 1) * 100, 2) : null,
    ret5: closes.length > 5 ? round((last / closes[closes.length - 6] - 1) * 100, 2) : null,
    volRatio5: volumeRecent !== null && volumeBase !== null && volumeBase > 0
      ? round(volumeRecent / volumeBase, 2)
      : null,
    // 一字板：当日最高=最低，买不到也卖不掉，直接不进候选
    oneWord: list.length > 0
      && Number.isFinite(list.at(-1).high)
      && Number.isFinite(list.at(-1).low)
      && list.at(-1).high > 0
      && list.at(-1).high === list.at(-1).low,
  }
}

function supportList(structure) {
  const list = [
    { name: 'MA5', value: structure.ma5 },
    { name: 'MA10', value: structure.ma10 },
    { name: 'MA20', value: structure.ma20 },
    { name: 'MA60', value: structure.ma60 },
    { name: '20 日平台下沿', value: structure.platformLow !== null ? structure.platformLow * 1.01 : null },
  ]
  return list
    .filter((item) => Number.isFinite(item.value) && item.value > 0)
    .sort((left, right) => right.value - left.value)
}

function pickBelow(candidates, ceiling, floor) {
  return candidates.find((item) => item.value < ceiling && item.value >= floor) ?? null
}

/**
 * Build the four rungs plus the stop, each with its anchor text.
 * @param {number} price current quote
 * @param {ReturnType<typeof readStructure>} structure
 */
export function buildLadder(price, structure) {
  const base = Number(price)
  if (!Number.isFinite(base) || base <= 0) {
    return {
      levels: { trial: 0, add1: 0, add2: 0, reduce: 0, stop: 0 },
      anchors: { trial: '', add1: '', add2: '', reduce: '', stop: '' },
      sanity: { code: 'unknown', note: '没有现价，无法给出价位' },
    }
  }
  const supports = supportList(structure)
  const floorForTrial = base * 0.92
  const trial = pickBelow(supports, base * 0.995, floorForTrial)
  const trialValue = trial !== null ? trial.value : base * 0.98
  const trialAnchor = trial !== null ? `回踩 ${trial.name} ${round(trial.value)}` : '缺少均线支撑，按 −2% 兜底'

  const add1 = pickBelow(supports, trialValue * 0.995, trialValue * 0.94)
  const add1Value = add1 !== null ? add1.value : trialValue * 0.97
  const add1Anchor = add1 !== null ? `${add1.name} ${round(add1.value)}` : '试仓价下方 3%'

  const add2 = pickBelow(supports, add1Value * 0.995, add1Value * 0.92)
  const add2Value = add2 !== null ? add2.value : add1Value * 0.96
  const add2Anchor = add2 !== null ? `${add2.name} ${round(add2.value)}` : '加仓价下方 4%'

  const high = Number.isFinite(structure.platformHigh) && structure.platformHigh > base * 1.01
    ? structure.platformHigh
    : null
  const reduceValue = high !== null ? high : base * 1.1
  const reduceAnchor = high !== null ? `20 日平台高点 ${round(high)}` : '没有前高压力位，按 +10% 兜底'

  // Stop: honour the platform, the volatility of this name, and a hard cap.
  const atr = Number.isFinite(structure.atr) ? structure.atr : null
  const candidates = []
  if (Number.isFinite(structure.platformLow) && structure.platformLow > 0) {
    candidates.push({ value: structure.platformLow * 0.99, anchor: `跌破 20 日平台下沿 ${round(structure.platformLow)}` })
  }
  if (atr !== null) {
    candidates.push({ value: base - 2 * atr, anchor: `2×ATR（${round(atr)}）` })
  }
  candidates.push({ value: base * (1 - MAX_STOP_PCT / 100), anchor: `−${MAX_STOP_PCT}% 硬顶` })
  const lowest = candidates.reduce((low, item) => (item.value < low.value ? item : low), candidates[0])
  const bounded = Math.min(
    Math.max(lowest.value, base * (1 - MAX_STOP_PCT / 100)),
    base * (1 - MIN_STOP_PCT / 100),
  )
  const stopAnchor = `${lowest.anchor}${bounded === lowest.value ? '' : '（受 4%–14% 区间约束）'}`

  const gap = ((base - trialValue) / base) * 100
  let sanity
  if (gap < 1.5) sanity = { code: 'too_close', note: `现价距试仓价仅 ${round(gap)}%，位置偏高，不追` }
  else if (gap > 8) sanity = { code: 'too_far', note: `现价距试仓价 ${round(gap)}%，明显走弱，需要重新评估` }
  else sanity = { code: 'ok', note: `现价距试仓价 ${round(gap)}%，回踩空间正常` }

  return {
    levels: {
      trial: round(trialValue),
      add1: round(add1Value),
      add2: round(add2Value),
      reduce: round(reduceValue),
      stop: round(bounded),
    },
    anchors: {
      trial: trialAnchor,
      add1: add1Anchor,
      add2: add2Anchor,
      reduce: reduceAnchor,
      stop: stopAnchor,
    },
    sanity,
  }
}

/**
 * Position sizing that matches the ladder. The numbers are deliberately coarse:
 * they are discipline, not optimisation.
 */
export function sizingFor(tier) {
  if (tier === 'open') {
    return {
      trial_pct: '10–20%',
      add_pct: '加仓后合计不超过 30%',
      single_cap_pct: '单票封顶 30%',
      note: '先按试仓价买 1–2 成；回踩 add1 不破再加 1 成；跌破止损离场，不补仓摊薄',
    }
  }
  if (tier === 'wait') {
    return {
      trial_pct: '0（等触发）',
      add_pct: '触发后按建仓档执行',
      single_cap_pct: '单票封顶 30%',
      note: '现在不挂买单，等试仓价的触发条件满足再按建仓档执行',
    }
  }
  if (tier === 'hold') {
    return {
      trial_pct: '维持现有仓位',
      add_pct: '盈利 5% 以上才考虑加仓',
      single_cap_pct: '单票封顶 30%',
      note: '已有仓位不追加，等回踩 add1 再说',
    }
  }
  return {
    trial_pct: '0',
    add_pct: '不加仓',
    single_cap_pct: '单票封顶 30%',
    note: '这一档不挂买单',
  }
}

export const LEVEL_RULES = {
  atr_period: ATR_PERIOD,
  platform_bars: PLATFORM_BARS,
  max_stop_pct: MAX_STOP_PCT,
  min_stop_pct: MIN_STOP_PCT,
}
