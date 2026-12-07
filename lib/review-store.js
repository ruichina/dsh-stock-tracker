/**
 * 复盘闭环：把每一次「建仓档」推荐留痕，事后按前向收益统计命中率。
 *
 * 只记建仓档，不是省事——弱观察档本来就写着「不挂买单」，把它算进胜率等于
 * 给评分模型记一笔它从未主张过的账。
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const DEFAULT_HISTORY = () => join(homedir(), '.dsh', 'stock-tracker', 'scan-history.jsonl')

function round(value, digits = 2) {
  if (!Number.isFinite(value)) return 0
  const scale = 10 ** digits
  return Math.round(value * scale) / scale
}

/** 台账换目录（测试）时，历史文件跟着走。 */
export function historyFile(env = process.env) {
  const ledger = env.DSH_STOCK_TRACKER_LEDGER
  if (typeof ledger === 'string' && ledger.length > 0) return join(dirname(ledger), 'scan-history.jsonl')
  return DEFAULT_HISTORY()
}

/**
 * 追加一次扫描里建议建仓的票。写入失败不能影响扫描本身。
 * @param {Array<{code: string, name?: string, score?: number, tier?: string, price?: number, levels?: object, industry?: string|null}>} candidates
 * @param {{now?: number, env?: NodeJS.ProcessEnv, file?: string}} [options]
 */
export async function recordScan(candidates, options = {}) {
  const list = (Array.isArray(candidates) ? candidates : [])
    .filter((row) => row && typeof row.code === 'string')
  const scoreOf = (row) => Number(row.score ?? row.score_total ?? 0)
  // 留痕口径只认建仓档。样本少是真问题，但解决办法是让扫描更频繁、
  // 候选池更大，而不是把「不挂买单」的弱观察算成一次主张。
  const tiers = Array.isArray(options.tiers) ? options.tiers : ['open']
  const rows = list
    .filter((row) => tiers.includes(row.tier))
    .map((row) => ({
      date: new Date(Number.isFinite(options.now) ? options.now : Date.now()).toISOString().slice(0, 10),
      code: row.code,
      name: row.name ?? '',
      score: scoreOf(row),
      heat: Number.isFinite(row.relative_heat) ? row.relative_heat : null,
      tier: row.tier ?? null,
      price: Number(row.price ?? 0),
      trial: Number(row.levels?.trial ?? 0),
      stop: Number(row.levels?.stop ?? 0),
      industry: row.industry ?? null,
    }))
  if (rows.length === 0) return { written: 0 }
  const file = options.file ?? historyFile(options.env)
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8')
  return { written: rows.length, file }
}

/** 读回历史记录，容忍半行与坏行。 */
export async function readHistory(options = {}) {
  const file = options.file ?? historyFile(options.env)
  let text = ''
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return null
      }
    })
    .filter((row) => row && typeof row.code === 'string' && typeof row.date === 'string')
}

/**
 * 用日线回看每条记录的 horizon 日收益。
 * @param {{records: Array, horizon?: number, fetchImpl?: typeof fetch, now?: number}} input
 */
export async function forwardReturns({ records = [], horizon = 5, fetchImpl = fetch, now = Date.now() }) {
  const cache = new Map()
  const benchmarkBars = await loadBenchmarkBars(fetchImpl)
  const results = []
  for (const record of records) {
    let bars = cache.get(record.code)
    if (bars === undefined) {
      try {
        const url = `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${record.code.startsWith('6') ? '1' : '0'}.${record.code}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=1&end=20500101&lmt=30`
        const response = await fetchImpl(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) })
        const body = await response.json()
        bars = (body?.data?.klines ?? []).map((line) => {
          const [date, , close] = String(line).split(',')
          return { date, close: Number(close) }
        })
      } catch {
        bars = []
      }
      cache.set(record.code, bars)
    }
    const entryIndex = bars.findIndex((bar) => bar.date >= record.date)
    if (entryIndex < 0) {
      results.push({ ...record, forward_pct: null, note: '回看时还没有后续行情' })
      continue
    }
    const entry = bars[entryIndex].close
    const at = (days) => {
      const idx = Math.min(bars.length - 1, entryIndex + days)
      if (idx <= entryIndex || !(entry > 0)) return null
      return round(((bars[idx].close - entry) / entry) * 100)
    }
    const forwardPct = at(horizon)
    const benchmarkPct = benchmarkAt(benchmarkBars, record.date, horizon)
    results.push({
      ...record,
      entry_date: bars[entryIndex].date,
      exit_date: bars[Math.min(bars.length - 1, entryIndex + horizon)].date,
      forward_pct: forwardPct,
      benchmark_pct: benchmarkPct,
      excess_pct: forwardPct !== null && benchmarkPct !== null ? round(forwardPct - benchmarkPct) : null,
      forward_pct_5: at(5),
      forward_pct_10: at(10),
      forward_pct_20: at(20),
      note: forwardPct === null ? '样本还不足 horizon 天' : null,
    })
  }
  return results
}

/** 沪深300 日线，作为前向收益的对照基准；取不到就整段留空，不编数字。 */
async function loadBenchmarkBars(fetchImpl) {
  try {
    const url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.000300&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=1&end=20500101&lmt=60'
    const response = await fetchImpl(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) })
    const body = await response.json()
    return (body?.data?.klines ?? []).map((line) => {
      const [date, , close] = String(line).split(',')
      return { date, close: Number(close) }
    })
  } catch {
    return []
  }
}

function benchmarkAt(bars, date, days) {
  if (!Array.isArray(bars) || bars.length === 0) return null
  const index = bars.findIndex((bar) => bar.date >= date)
  if (index < 0) return null
  const exit = Math.min(bars.length - 1, index + days)
  if (exit <= index || !(bars[index].close > 0)) return null
  return round(((bars[exit].close - bars[index].close) / bars[index].close) * 100)
}

function wilsonInterval(successes, total, z = 1.96) {
  if (!(total > 0)) return null
  const p = successes / total
  const denom = 1 + (z * z) / total
  const centre = p + (z * z) / (2 * total)
  const spread = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))
  return [round(((centre - spread) / denom) * 100, 1), round(((centre + spread) / denom) * 100, 1)]
}

/** 命中率、超额、分档单调性与 5/10/20 日多周期统计。 */
export function summarizeReturns(rows = []) {
  const usable = rows.filter((row) => Number.isFinite(row.forward_pct))
  const empty = {
    count: 0, win_rate: null, win_rate_ci: null, avg_return: null, avg_win: null, avg_loss: null,
    payoff: null, best: null, worst: null, avg_excess: null, excess_win_rate: null,
    by_bucket: [], multi_horizon: null,
  }
  if (usable.length === 0) return empty
  const wins = usable.filter((row) => row.forward_pct > 0)
  const losses = usable.filter((row) => row.forward_pct <= 0)
  const sum = (list, key = 'forward_pct') => list.reduce((total, row) => total + (Number.isFinite(row[key]) ? row[key] : 0), 0)
  const avgWin = wins.length > 0 ? sum(wins) / wins.length : 0
  const avgLoss = losses.length > 0 ? sum(losses) / losses.length : 0
  const withExcess = usable.filter((row) => Number.isFinite(row.excess_pct))
  const buckets = [
    ['>=8', (s) => s >= 8],
    ['7–8', (s) => s >= 7 && s < 8],
    ['6.5–7', (s) => s >= 6.5 && s < 7],
    ['<6.5', (s) => s < 6.5],
  ]
  const horizonStat = (key) => {
    const group = usable.filter((row) => Number.isFinite(row[key]))
    if (group.length === 0) return null
    const win = group.filter((row) => row[key] > 0)
    return { count: group.length, avg_return: round(sum(group, key) / group.length), win_rate: round((win.length / group.length) * 100, 1) }
  }
  return {
    count: usable.length,
    win_rate: round((wins.length / usable.length) * 100, 1),
    win_rate_ci: wilsonInterval(wins.length, usable.length),
    avg_return: round(sum(usable) / usable.length),
    avg_win: round(avgWin),
    avg_loss: round(avgLoss),
    payoff: avgLoss < 0 ? round(avgWin / Math.abs(avgLoss)) : null,
    best: round(Math.max(...usable.map((row) => row.forward_pct))),
    worst: round(Math.min(...usable.map((row) => row.forward_pct))),
    avg_excess: withExcess.length > 0 ? round(sum(withExcess, 'excess_pct') / withExcess.length) : null,
    excess_win_rate: withExcess.length > 0
      ? round((withExcess.filter((row) => row.excess_pct > 0).length / withExcess.length) * 100, 1)
      : null,
    by_bucket: buckets.map(([label, test]) => {
      const group = usable.filter((row) => test(Number(row.score ?? 0)))
      return { bucket: label, count: group.length, avg_return: group.length > 0 ? round(sum(group) / group.length) : null }
    }),
    multi_horizon: {
      d5: horizonStat('forward_pct_5'),
      d10: horizonStat('forward_pct_10'),
      d20: horizonStat('forward_pct_20'),
    },
  }
}

/** 前向收益天数统一在这里夹到 3–20，工具与路由都不各自校验。 */
export function normalizeHorizon(value, fallback = 5) {
  const numeric = Math.trunc(Number(value))
  if (!Number.isFinite(numeric)) return fallback
  return Math.min(20, Math.max(3, numeric))
}

/** 一次拿全：历史 + 前向收益 + 汇总。 */
export async function reviewScanHistory({ horizon = 5, fetchImpl = fetch, now = Date.now(), env = process.env } = {}) {
  horizon = normalizeHorizon(horizon)
  const records = await readHistory({ env })
  const rows = await forwardReturns({ records, horizon, fetchImpl, now })
  return { horizon, records: rows, summary: summarizeReturns(rows) }
}
