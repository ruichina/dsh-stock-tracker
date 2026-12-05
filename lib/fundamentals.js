/**
 * 业绩三件套里的两件：扣非质量与估值分位。
 *
 * 归母净利润里混着卖资产、政府补助这类一次性收入，只看净利同比容易被
 * 一次性收益骗过去。扣非率 = 扣非每股收益 / 基本每股收益：低于 0.8 说明
 * 有相当一部分利润不来自主营，评分要打折。
 *
 * 估值分位用候选池横截面算，而不是跟自身历史比——候选池就是「本轮的备选」，
 * 跟同期对手比 PE/PB 谁更便宜，才是选股时真正要回答的问题。
 */

/**
 * 扣非率：优先用金额口径（扣非净利润 / 归母净利润），两者都取自
 * F10 主要指标接口的同一条记录，口径一致、不用换算总股本；
 * 金额缺了再退回每股口径（扣非 EPS / 基本 EPS）。都缺返回 null，不猜。
 */
export function deductRatio(fin = null) {
  if (fin === null || typeof fin !== 'object') return null
  const netProfit = Number(fin.netProfit)
  const deductProfit = Number(fin.deductProfit)
  if (Number.isFinite(netProfit) && Number.isFinite(deductProfit) && netProfit > 0 && deductProfit > 0) {
    return Math.round((deductProfit / netProfit) * 100) / 100
  }
  const eps = Number(fin.eps)
  const deductEps = Number(fin.deductEps)
  if (!Number.isFinite(eps) || !Number.isFinite(deductEps) || eps <= 0 || deductEps <= 0) return null
  return Math.round((deductEps / eps) * 100) / 100
}

/** 扣非率对业绩分的调整：越低越打折，最多 −0.8。 */
export function deductAdjustment(ratio) {
  if (ratio === null || !Number.isFinite(ratio)) return { delta: 0, note: null }
  if (ratio >= 0.95) return { delta: 0, note: `扣非率 ${Math.round(ratio * 100)}%，利润几乎全来自主营` }
  if (ratio >= 0.8) return { delta: -0.2, note: `扣非率 ${Math.round(ratio * 100)}%，有少量非经常性损益` }
  if (ratio >= 0.6) return { delta: -0.5, note: `扣非率 ${Math.round(ratio * 100)}%，利润明显依赖非经常性损益` }
  return { delta: -0.8, note: `扣非率 ${Math.round(ratio * 100)}%，主营利润薄，业绩含金量低` }
}

/** 池内百分位：value 越小越好时 higherIsBetter=false。 */
function rankInPool(value, pool, higherIsBetter = false) {
  const valid = pool.filter(Number.isFinite)
  if (!Number.isFinite(value) || valid.length < 3) return null
  let better = 0
  for (const other of valid) {
    if (other === value) continue
    if (higherIsBetter ? other < value : other > value) better += 1
  }
  return better / (valid.length - 1)
}

/** 估值分 0–2：PE、PB 各按池内百分位打分后取均值，缺一个就用另一个。 */
export function valuationScore(snapshot = null, pool = []) {
  if (snapshot === null || typeof snapshot !== 'object') return null
  const pe = Number(snapshot.pe)
  const pb = Number(snapshot.pb)
  // 亏损股 PE 是负数或缺失，PB 才是有意义的锚。
  const peOk = Number.isFinite(pe) && pe > 0
  const pbOk = Number.isFinite(pb) && pb > 0
  const parts = []
  if (peOk) {
    const rank = rankInPool(pe, pool.map((item) => Number(item?.pe)))
    if (rank !== null) parts.push(rank)
  }
  if (pbOk) {
    const rank = rankInPool(pb, pool.map((item) => Number(item?.pb)))
    if (rank !== null) parts.push(rank)
  }
  if (parts.length === 0) return null
  const average = parts.reduce((sum, value) => sum + value, 0) / parts.length
  return Math.round(average * 2 * 10) / 10
}

/** 把估值分与扣非调整合进业绩维度，结果仍在 0–2。 */
export function blendPerformance({ base, valuation, ratio }) {
  const clampedBase = Math.min(2, Math.max(0, Number.isFinite(base) ? base : 0))
  let score = clampedBase
  if (Number.isFinite(valuation)) score = clampedBase * 0.7 + valuation * 0.3
  const { delta, note } = deductAdjustment(ratio)
  score = Math.min(2, Math.max(0, score + delta))
  return { score: Math.round(score * 10) / 10, note }
}
