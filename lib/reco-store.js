/**
 * 推荐状态机落库。
 *
 * 之前「状态」是拿现价实时判的：早上是「待触发」，下午回踩了就变「已回踩」，
 * 但没人知道它今天到底是新进的还是昨天就在、是升级了还是掉档了。把每天的
 * 扫描结果落一份快照，第二天就能给出变化（新增 / 升级 / 降级 / 维持 / 退出），
 * 这是「推荐留痕」和「复盘」的前置条件。
 *
 * 只留最近 30 天：状态机的价值在于对比邻日，不需要无限历史。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const SNAPSHOT_VERSION = 1
export const KEEP_DAYS = 30

const TIER_RANK = { weak: 1, wait: 2, open: 3 }

/** 默认与台账同目录，测试可用 DSH_STOCK_TRACKER_LEDGER 指向临时目录。 */
export function snapshotFile(env = process.env) {
  const ledger = env?.DSH_STOCK_TRACKER_LEDGER
  if (typeof ledger === 'string' && ledger.length > 0) return join(dirname(ledger), 'recommendations.json')
  return join(homedir(), '.dsh', 'stock-tracker', 'recommendations.json')
}

function dayOf(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10)
}

async function readAll(file) {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || typeof parsed.days !== 'object' || parsed.days === null) {
      return { version: SNAPSHOT_VERSION, days: {} }
    }
    return { version: SNAPSHOT_VERSION, days: parsed.days }
  } catch {
    // 文件不存在、被写坏、或读到半截 JSON：当作还没有历史，不去猜。
    return { version: SNAPSHOT_VERSION, days: {} }
  }
}

/** 前一天（或最近一次更早的）快照里这只票的记录。 */
export function previousOf(days, code, today) {
  const dates = Object.keys(days).filter((date) => date < today).sort()
  for (let index = dates.length - 1; index >= 0; index -= 1) {
    const row = (days[dates[index]] ?? []).find((item) => item.code === code)
    if (row !== undefined) return { date: dates[index], row }
  }
  return null
}

/** 把今天的候选写进快照（同一天重复扫描覆盖，不追加）。 */
export async function saveSnapshot(rows, { now = Date.now(), file = snapshotFile() } = {}) {
  const today = dayOf(now)
  const all = await readAll(file)
  all.days[today] = rows.map((row) => ({
    code: row.code,
    name: row.name ?? '',
    tier: row.tier ?? null,
    score: row.score_total ?? null,
    status: row.status ?? null,
    data_quality: row.data_quality ?? null,
    price: row.price ?? null,
    trial: row.levels?.trial ?? null,
    stop: row.levels?.stop ?? null,
  }))
  // 按日期保留最近 KEEP_DAYS 天，防止文件无限增长。
  const dates = Object.keys(all.days).sort()
  for (const date of dates.slice(0, Math.max(0, dates.length - KEEP_DAYS))) delete all.days[date]
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify({ version: SNAPSHOT_VERSION, updated_at: new Date(now).toISOString(), days: all.days }, null, 2)}\n`, 'utf8')
  return { file, date: today, count: all.days[today].length }
}

/** 与上一次快照比：新增 / 升级 / 降级 / 维持 / 重新入选。 */
export function changeOf(row, previous) {
  if (previous === null || previous === undefined) return 'new'
  const before = TIER_RANK[previous.row.tier] ?? 0
  const after = TIER_RANK[row.tier] ?? 0
  if (after > before) return 'up'
  if (after < before) return 'down'
  return 'same'
}

/** 给候选挂上 status_change，然后再落今天的快照。 */
export async function annotateAndSave(rows, { now = Date.now(), file = snapshotFile() } = {}) {
  const today = dayOf(now)
  const all = await readAll(file)
  const enriched = rows.map((row) => {
    const change = changeOf(row, previousOf(all.days, row.code, today))
    return { ...row, status_change: change }
  })
  try {
    await saveSnapshot(enriched, { now, file })
    return { rows: enriched, saved: true, error: null }
  } catch (error) {
    // 写不进快照不该让整次扫描失败：结果照样给，只记一条错误。
    return { rows: enriched, saved: false, error: error instanceof Error ? error.message : String(error) }
  }
}
