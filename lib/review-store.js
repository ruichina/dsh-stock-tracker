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
  const rows = (Array.isArray(candidates) ? candidates : [])
    .filter((row) => row && row.tier === 'open' && typeof row.code === 'string')
    .map((row) => ({
      date: new Date(Number.isFinite(options.now) ? options.now : Date.now()).toISOString().slice(0, 10),
      code: row.code,
      name: row.name ?? '',
      score: Number(row.score ?? row.score_total ?? 0),
      tier: row.tier,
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
      results.push({ ...record, forward: null, note: '回看时还没有后续行情' })
      continue
    }
    const exitIndex = Math.min(bars.length - 1, entryIndex + horizon)
    const entry = bars[entryIndex].close
    const exit = bars[exitIndex].close
    const hasEnough = exitIndex > entryIndex
    results.push({
      ...record,
      entry_date: bars[entryIndex].date,
      exit_date: bars[exitIndex].date,
      forward_pct: hasEnough && entry > 0 ? round(((exit - entry) / entry) * 100) : null,
      note: hasEnough ? null : '样本还不足 horizon 天',
    })
  }
  return results
}

/** 各档位/各分段的命中率与盈亏比。 */
export function summarizeReturns(rows = []) {
  const usable = rows.filter((row) => Number.isFinite(row.forward_pct))
  if (usable.length === 0) {
    return { count: 0, win_rate: null, avg_return: null, avg_win: null, avg_loss: null, payoff: null, best: null, worst: null }
  }
  const wins = usable.filter((row) => row.forward_pct > 0)
  const losses = usable.filter((row) => row.forward_pct <= 0)
  const sum = (list) => list.reduce((total, row) => total + row.forward_pct, 0)
  const avgWin = wins.length > 0 ? sum(wins) / wins.length : 0
  const avgLoss = losses.length > 0 ? sum(losses) / losses.length : 0
  return {
    count: usable.length,
    win_rate: round((wins.length / usable.length) * 100, 1),
    avg_return: round(sum(usable) / usable.length),
    avg_win: round(avgWin),
    avg_loss: round(avgLoss),
    payoff: avgLoss < 0 ? round(avgWin / Math.abs(avgLoss)) : null,
    best: round(Math.max(...usable.map((row) => row.forward_pct))),
    worst: round(Math.min(...usable.map((row) => row.forward_pct))),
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
