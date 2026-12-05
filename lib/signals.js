/**
 * Signal layer: capital trend, volume structure and divergence warnings.
 *
 * The scoring model answers "how good is this name compared with the others".
 * This module answers "is the money and the tape agreeing with the price" —
 * the checks a trader makes before pressing a button.
 */

function round(value, digits = 2) {
  if (!Number.isFinite(value)) return 0
  const scale = 10 ** digits
  return Math.round(value * scale) / scale
}

function sum(values) {
  return values.reduce((total, value) => total + (Number.isFinite(value) ? value : 0), 0)
}

function closeOf(bar) {
  return Number(bar?.close)
}

/** Wilder-style RSI over the last `period` closes. */
export function rsiSeries(closes, period = 6) {
  const values = closes.filter((value) => Number.isFinite(value))
  const output = new Array(values.length).fill(null)
  if (values.length <= period) return output
  let gains = 0
  let losses = 0
  for (let index = 1; index <= period; index += 1) {
    const delta = values[index] - values[index - 1]
    if (delta >= 0) gains += delta
    else losses -= delta
  }
  let averageGain = gains / period
  let averageLoss = losses / period
  output[period] = averageLoss === 0 ? 100 : 100 - (100 / (1 + averageGain / averageLoss))
  for (let index = period + 1; index < values.length; index += 1) {
    const delta = values[index] - values[index - 1]
    const gain = delta > 0 ? delta : 0
    const loss = delta < 0 ? -delta : 0
    averageGain = ((averageGain * (period - 1)) + gain) / period
    averageLoss = ((averageLoss * (period - 1)) + loss) / period
    output[index] = averageLoss === 0 ? 100 : 100 - (100 / (1 + averageGain / averageLoss))
  }
  return output
}

/**
 * Multi-day capital trend. Single-day inflow is easy to fake; three and five
 * days plus the big-order share tell whether the money is staying.
 * @param {Array<{netAmount?: number, large?: number, super?: number, small?: number, mid?: number}>} flows
 */
export function capitalTrend(flows = []) {
  const rows = (Array.isArray(flows) ? flows : [])
    .map((row) => ({
      net: Number(row?.netAmount),
      large: Number(row?.large) || 0,
      super: Number(row?.super) || 0,
      small: Number(row?.small) || 0,
      mid: Number(row?.mid) || 0,
    }))
    .filter((row) => Number.isFinite(row.net))
  if (rows.length === 0) {
    return { available: false, days3: 0, days5: 0, streak: 0, bigShare: null, note: '资金数据缺失' }
  }
  const days3 = sum(rows.slice(-3).map((row) => row.net))
  const days5 = sum(rows.slice(-5).map((row) => row.net))
  let streak = 0
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index].net > 0) streak += 1
    else break
  }
  const absolute = sum(rows.slice(-5).flatMap((row) => [Math.abs(row.large), Math.abs(row.super)]))
  const total = sum(rows.slice(-5).flatMap((row) => [Math.abs(row.net), Math.abs(row.small), Math.abs(row.mid)]))
  const bigShare = total > 0 && absolute > 0 ? round((absolute / total) * 100, 1) : null
  const direction = days5 > 0 ? '净流入' : '净流出'
  const note = `近 3 日 ${(days3 / 1e8).toFixed(2)} 亿、5 日 ${(days5 / 1e8).toFixed(2)} 亿（${direction}）`
    + (streak > 0 ? `，连续 ${streak} 天流入` : '')
    + (bigShare === null ? '' : `，大单+超大单占比 ${bigShare}%`)
  return { available: true, days3, days5, streak, bigShare, note }
}

/**
 * Volume structure: an up-leg on shrinking volume and a pullback on heavy
 * volume are both warnings, even when the moving averages look fine.
 * @param {Array<{close: number, volume?: number}>} klines
 */
export function volumeStructure(klines = []) {
  const rows = (Array.isArray(klines) ? klines : [])
    .map((bar) => {
    const raw = Number(bar?.volume ?? bar?.vol);
    // Some sources only ship the turnover value; comparing up vs down days still
    // works with money, as long as the whole series uses the same unit.
    return { close: closeOf(bar), volume: Number.isFinite(raw) && raw > 0 ? raw : Number(bar?.amount) };
  })
    .filter((bar) => Number.isFinite(bar.close) && Number.isFinite(bar.volume) && bar.volume > 0)
  if (rows.length < 11) return { available: false, upRatio: null, downRatio: null, note: '日线不足 11 根' }
  const window = rows.slice(-11)
  const upVolumes = []
  const downVolumes = []
  for (let index = 1; index < window.length; index += 1) {
    if (window[index].close >= window[index - 1].close) upVolumes.push(window[index].volume)
    else downVolumes.push(window[index].volume)
  }
  const average = (list) => (list.length === 0 ? null : sum(list) / list.length)
  const upRatio = average(upVolumes)
  const downRatio = average(downVolumes)
  const baseline = average(window.map((bar) => bar.volume))
  const note = baseline === null || baseline <= 0
    ? '成交结构无法判定'
    : `上涨日均量 ${round(upRatio / baseline, 2)}×、下跌日均量 ${round(downRatio / baseline, 2)}×（近 10 日）`
  return {
    available: upRatio !== null && downRatio !== null,
    upRatio,
    downRatio,
    ratio: upRatio !== null && downRatio !== null && downRatio > 0 ? round(upRatio / downRatio, 2) : null,
    note,
  }
}

/**
 * Top divergence: price makes a higher high while RSI makes a lower high.
 * Cheap, deterministic, and good enough to put on a warning list.
 */
export function divergenceOf(klines = []) {
  const closes = (Array.isArray(klines) ? klines : [])
    .map(closeOf)
    .filter((value) => Number.isFinite(value))
  if (closes.length < 22) return { divergence: null, note: null }
  const recent = closes.slice(-22)
  const rsi = rsiSeries(recent, 6)
  const firstHalf = recent.slice(0, 12)
  const secondHalf = recent.slice(11)
  const firstIndex = firstHalf.indexOf(Math.max(...firstHalf))
  const secondIndex = 11 + secondHalf.indexOf(Math.max(...secondHalf))
  const firstRsi = rsi[firstIndex]
  const secondRsi = rsi[secondIndex]
  if (!Number.isFinite(firstRsi) || !Number.isFinite(secondRsi)) return { divergence: null, note: null }
  if (recent[secondIndex] > recent[firstIndex] && secondRsi < firstRsi - 1) {
    return {
      divergence: 'top',
      note: `RSI 顶背离：价格新高 ${round(recent[secondIndex])} 但 RSI ${round(secondRsi, 1)} < 前高 ${round(firstRsi, 1)}`,
    }
  }
  if (recent[secondIndex] < recent[firstIndex] && secondRsi > firstRsi + 1) {
    return {
      divergence: 'bottom',
      note: `RSI 底背离：价格新低 ${round(recent[secondIndex])} 但 RSI ${round(secondRsi, 1)} > 前低 ${round(firstRsi, 1)}`,
    }
  }
  return { divergence: null, note: null }
}

/**
 * Everything the scan needs about money and tape, in one call.
 * @param {{klines?: Array, flows?: Array, ret5?: number}} input
 */
export function readSignals({ klines = [], flows = [], ret5 = null } = {}) {
  const capital = capitalTrend(flows)
  const volume = volumeStructure(klines)
  const divergence = divergenceOf(klines)
  const warnings = []
  if (capital.available && Number.isFinite(ret5) && ret5 > 2 && capital.days5 < 0) {
    warnings.push(`股价近 5 日涨 ${round(ret5)}%，资金却净流出 ${(capital.days5 / 1e8).toFixed(2)} 亿（价涨钱走）`)
  }
  if (volume.ratio !== null && Number.isFinite(ret5) && ret5 < 0 && volume.ratio < 1) {
    warnings.push('回调放量：下跌日均量高于上涨日均量，抛压偏重')
  }
  if (divergence.divergence === 'top') warnings.push(divergence.note)
  return { capital, volume, divergence, warnings }
}
