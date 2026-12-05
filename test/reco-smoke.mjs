import assert from 'node:assert/strict'
/**
 * 状态机落库：同一天重复扫描要覆盖、跨天要给变化标记、超期要淘汰。
 * 这里用临时文件驱动真实的读写路径，不 mock fs。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { KEEP_DAYS, changeOf, previousOf, saveSnapshot, snapshotFile } from '../lib/reco-store.js'

const dir = await mkdtemp(join(tmpdir(), 'dsh-stock-tracker-reco-'))
const file = join(dir, 'recommendations.json')
const DAY = 24 * 60 * 60 * 1000
const day = (offset) => new Date(Date.UTC(2026, 11, 5) + offset * DAY).getTime()

const row = (code, tier, extra = {}) => ({
  code,
  name: `股票${code}`,
  tier,
  score_total: 7.2,
  status: '待触发',
  data_quality: 'ok',
  price: 10,
  levels: { trial: 9.8, stop: 9.3 },
  ...extra,
})

const results = []
const check = (name, fn) => {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error.message })
  }
}

try {
  await saveSnapshot([row('600519', 'open'), row('000001', 'weak')], { now: day(0), file })
  const first = JSON.parse(await readFile(file, 'utf8'))
  check('首次落库写入当天与版本号', () => {
    assert.equal(first.version, 1)
    assert.equal(first.days['2026-12-05'].length, 2)
    assert.equal(first.days['2026-12-05'][0].trial, 9.8)
  })

  // 同一天再扫一次：覆盖而不是追加。
  await saveSnapshot([row('600519', 'open')], { now: day(0), file })
  const again = JSON.parse(await readFile(file, 'utf8'))
  check('同一天重复扫描覆盖当天快照', () => {
    assert.equal(again.days['2026-12-05'].length, 1)
  })

  await saveSnapshot([row('600519', 'wait')], { now: day(1), file })
  const second = JSON.parse(await readFile(file, 'utf8'))
  check('前一天能找到同一只票的记录', () => {
    const previous = previousOf(second.days, '600519', '2026-12-06')
    assert.equal(previous.date, '2026-12-05')
    assert.equal(previous.row.tier, 'open')
  })

  check('降档判为 down，升档判为 up，同档判为 same，没历史判为 new', () => {
    assert.equal(changeOf({ code: 'A', tier: 'wait' }, { row: { tier: 'open' } }), 'down')
    assert.equal(changeOf({ code: 'A', tier: 'open' }, { row: { tier: 'wait' } }), 'up')
    assert.equal(changeOf({ code: 'A', tier: 'open' }, { row: { tier: 'open' } }), 'same')
    assert.equal(changeOf({ code: 'A', tier: 'weak' }, null), 'new')
  })

  // 造 40 天历史，确认只保留最近 KEEP_DAYS 天。
  const many = {}
  for (let index = 0; index < KEEP_DAYS + 10; index += 1) {
    const stamp = new Date(Date.UTC(2026, 0, 1) + index * DAY).toISOString().slice(0, 10)
    many[stamp] = [row('600519', 'open')]
  }
  const { writeFile } = await import('node:fs/promises')
  await writeFile(file, JSON.stringify({ version: 1, days: many }), 'utf8')
  await saveSnapshot([row('600519', 'open')], { now: day(0), file })
  const pruned = JSON.parse(await readFile(file, 'utf8'))
  check(`快照只保留最近 ${KEEP_DAYS} 天`, () => {
    assert.ok(Object.keys(pruned.days).length <= KEEP_DAYS)
  })

  check('台账目录设置会带着快照走', () => {
    const path = snapshotFile({ DSH_STOCK_TRACKER_LEDGER: join(dir, 'ledger.json') })
    assert.equal(path, join(dir, 'recommendations.json'))
  })
} finally {
  await rm(dir, { recursive: true, force: true })
}

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(`${item.ok ? '✓' : '✗'} ${item.name}${item.ok ? '' : ` — ${item.message}`}`)
}
console.log(`\n${results.length - failed.length}/${results.length} 项通过`)
if (failed.length > 0) process.exitCode = 1
