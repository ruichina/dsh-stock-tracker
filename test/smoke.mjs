/**
 * Smoke test for the ledger core. No DSH imports, no network: run with
 * `node test/smoke.mjs` from the package root.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  LedgerError,
  StockLedger,
  computePnl,
  normalizeCode,
  parsePrice,
  parseQuantity,
  totalsOf,
} from '../lib/ledger.js'

const root = await mkdtemp(join(tmpdir(), 'stock-tracker-'))
const file = join(root, 'nested', 'ledger.json')
let failures = 0

async function check(label, fn) {
  try {
    await fn()
    console.log(`ok   ${label}`)
  } catch (error) {
    failures += 1
    console.error(`FAIL ${label}\n${error instanceof Error ? error.stack : error}`)
  }
}

async function rejects(label, fn, reason) {
  await check(label, async () => {
    await assert.rejects(fn, (error) => {
      assert.ok(error instanceof LedgerError, `expected LedgerError, got ${error}`)
      if (reason) assert.equal(error.code, reason)
      return true
    })
  })
}

await mkdir(root, { recursive: true })

await check('missing ledger reads as empty', async () => {
  const ledger = new StockLedger(file)
  const snapshot = await ledger.view()
  assert.deepEqual(snapshot.positions, [])
  assert.deepEqual(snapshot.totals, { cost: 0, market_value: 0, pnl: 0, pnl_pct: 0, realized_pnl: 0 })
})

await check('first open creates a flat position', async () => {
  const ledger = new StockLedger(file)
  const result = await ledger.open({ code: '600519', price: 1500, quantity: 100, name: '贵州茅台' })
  assert.equal(result.created, true)
  assert.equal(result.position.pnl, 0)
  assert.equal(result.position.pnl_pct, 0)
  assert.equal(result.position.last_price, 1500)
  assert.equal(result.count, 1)
})

await check('repeat open merges at weighted-average cost', async () => {
  const ledger = new StockLedger(file)
  const result = await ledger.open({ code: '600519', price: 1600, quantity: 100, name: '' })
  assert.equal(result.created, false)
  assert.equal(result.position.price, 1550)
  assert.equal(result.position.quantity, 200)
  assert.equal(result.position.last_price, 1500)
  assert.equal(result.position.pnl, -10000)
  assert.equal(result.position.pnl_pct, -3.23)
  assert.equal(result.position.name, '贵州茅台')
})

await check('applyPrices updates pnl and persists computed fields', async () => {
  const ledger = new StockLedger(file)
  const applied = await ledger.applyPrices([{ code: '600519', price: 1613, name: '贵州茅台' }])
  assert.equal(applied.missing.length, 0)
  assert.equal(applied.updated[0].pnl, 12600)
  assert.equal(applied.updated[0].pnl_pct, 4.06)

  const onDisk = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(onDisk.version, 1)
  assert.equal(onDisk.positions[0].pnl, 12600)
  assert.equal(onDisk.positions[0].pnl_pct, 4.06)
  assert.equal(onDisk.positions[0].code, '600519')
})

await check('second code and portfolio totals', async () => {
  const ledger = new StockLedger(file)
  await ledger.open({ code: '000001', price: 10, quantity: 1000, name: '平安银行' })
  const snapshot = await ledger.view()
  assert.equal(snapshot.count, 2)
  assert.deepEqual(snapshot.totals, {
    cost: 320000,
    market_value: 332600,
    pnl: 12600,
    pnl_pct: 3.94,
    realized_pnl: 0,
  })
  assert.equal((await ledger.view('000001')).count, 1)

  const filtered = await ledger.view('000001')
  assert.deepEqual(filtered.totals, {
    cost: 10000,
    market_value: 10000,
    pnl: 0,
    pnl_pct: 0,
    realized_pnl: 0,
  })
})

await check('unknown code is never created by applyPrices', async () => {
  const ledger = new StockLedger(file)
  const applied = await ledger.applyPrices([{ code: '300750', price: 200 }])
  assert.deepEqual(applied.missing, ['300750'])
  assert.equal((await ledger.view()).count, 2)
})

await check('concurrent opens all land', async () => {
  const ledger = new StockLedger(file)
  await Promise.all(Array.from({ length: 20 }, () => ledger.open({
    code: '600036', price: 30, quantity: 100, name: '招商银行',
  })))
  const position = (await ledger.view('600036')).positions[0]
  assert.equal(position.quantity, 2000)
  assert.equal(position.price, 30)
})

await rejects('rejects a short code', async () => normalizeCode('60051'), 'INVALID_CODE')
await rejects('rejects a non-numeric code', async () => normalizeCode('60051X'), 'INVALID_CODE')
await rejects('rejects code 1 (lost leading zeros)', async () => normalizeCode(1), 'INVALID_CODE')
await rejects('rejects zero price', async () => parsePrice(0), 'INVALID_PRICE')
await rejects('rejects negative price', async () => parsePrice(-1), 'INVALID_PRICE')
await rejects('rejects fractional quantity', async () => parseQuantity(1.5), 'INVALID_QUANTITY')
await rejects('rejects zero quantity', async () => parseQuantity(0), 'INVALID_QUANTITY')

await check('computePnl keeps pnl_pct a percentage', async () => {
  assert.deepEqual(computePnl({ price: 10, quantity: 100, last_price: 11 }), { pnl: 100, pnl_pct: 10 })
})

await check('totalsOf tolerates an empty portfolio', async () => {
  assert.deepEqual(totalsOf([]), { cost: 0, market_value: 0, pnl: 0, pnl_pct: 0, realized_pnl: 0 })
})

await check('a corrupt file fails loudly instead of being overwritten', async () => {
  const broken = join(root, 'broken.json')
  await writeFile(broken, '{ not json', 'utf8')
  const ledger = new StockLedger(broken)
  await assert.rejects(ledger.view(), (error) => error.code === 'CORRUPT_LEDGER')
})

await check('invalid rows are skipped, valid rows survive', async () => {
  const mixed = join(root, 'mixed.json')
  await writeFile(mixed, JSON.stringify({
    version: 1,
    positions: [
      { code: '600519', price: 100, quantity: 10, last_price: 110 },
      { code: 'bad', price: 100, quantity: 10 },
      { code: '000001', price: 0, quantity: 10 },
    ],
  }), 'utf8')
  const snapshot = await new StockLedger(mixed).view()
  assert.equal(snapshot.count, 1)
  assert.equal(snapshot.positions[0].pnl, 100)
})

await check('open() itself rejects a bad code and writes nothing', async () => {
  // Both stock_open and the page's "+" dialog call this method, so the
  // six-digit rule must live here — not duplicated in the tool handler.
  const guarded = new StockLedger(join(root, 'guarded', 'ledger.json'))
  await assert.rejects(
    () => guarded.open({ code: '12345', price: 10, quantity: 100 }),
    (error) => error instanceof LedgerError && error.code === 'INVALID_CODE',
  )
  await assert.rejects(
    () => guarded.open({ code: '600519', price: 0, quantity: 100 }),
    (error) => error instanceof LedgerError && error.code === 'INVALID_PRICE',
  )
  await assert.rejects(
    () => guarded.open({ code: '600519', price: 10, quantity: 1.5 }),
    (error) => error instanceof LedgerError && error.code === 'INVALID_QUANTITY',
  )
  const snapshot = await guarded.view()
  assert.equal(snapshot.count, 0)
})

await check('history can be narrowed to one closed month', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-stock-ledger-month-'))
  const file = join(dir, 'ledger.json')
  const ledger = new StockLedger(file)
  await ledger.open({ code: '600519', price: 100, quantity: 100 })
  await ledger.close({ code: '600519', close_price: 110 })
  const data = JSON.parse(await readFile(file, 'utf8'))
  data.closed[0].closed_at = '2026-11-03T02:00:00.000Z'
  await writeFile(file, JSON.stringify(data))
  await ledger.open({ code: '000001', price: 10, quantity: 100 })
  await ledger.close({ code: '000001', close_price: 9 })

  const all = await ledger.history()
  assert.equal(all.closed.length, 2)
  assert.deepEqual(all.months, ['2026-12', '2026-11'])

  const november = await ledger.history({ month: '2026-11' })
  assert.equal(november.closed.length, 1)
  assert.equal(november.closed[0].code, '600519')
  assert.equal(november.summary.count, 1)
  assert.equal(november.summary.win_rate, 100)

  const december = await ledger.history({ month: '2026-12' })
  assert.equal(december.closed.length, 1)
  assert.equal(december.closed[0].code, '000001')
  assert.equal(december.summary.win_rate, 0)

  await assert.rejects(
    () => ledger.history({ month: '2026-13-01' }),
    (error) => error instanceof LedgerError && error.code === 'INVALID_MONTH',
  )
  await rm(dir, { recursive: true, force: true })
})

await check('reduce books the T leg without moving the cost basis', async () => {
  const dir = await mkdtemp(join(root, 'reduce-'))
  const ledger = new StockLedger(join(dir, 'ledger.json'))
  await ledger.open({ code: '600519', price: 1550, quantity: 200, name: '贵州茅台' })
  await ledger.applyPrices([{ code: '600519', price: 1600 }])

  const partial = await ledger.reduce({ code: '600519', price: 1600, quantity: 100 })
  assert.equal(partial.closed, false)
  assert.equal(partial.position.quantity, 100)
  assert.equal(partial.position.price, 1550)
  assert.equal(partial.position.realized_pnl, 5000)
  assert.equal(partial.position.sold_quantity, 100)
  assert.equal(partial.totals.realized_pnl, 5000)

  const rest = await ledger.reduce({ code: '600519', price: 1500, quantity: 100 })
  assert.equal(rest.closed, true)
  assert.equal(rest.record.quantity, 200)
  assert.equal(rest.record.realized_pnl, 0)
  assert.equal(rest.record.realized_pct, 0)
  assert.equal(rest.record.hold_days >= 1, true)
  assert.equal(rest.count, 0)
  assert.equal(rest.history.count, 1)
  assert.equal((await ledger.view()).count, 0)

  await assert.rejects(
    () => ledger.reduce({ code: '600519', price: 1500, quantity: 1 }),
    (error) => error instanceof LedgerError && error.code === 'NOT_FOUND',
  )
  await rm(dir, { recursive: true, force: true })
})

await check('reduce refuses to sell more than is held', async () => {
  const dir = await mkdtemp(join(root, 'reduce-over-'))
  const ledger = new StockLedger(join(dir, 'ledger.json'))
  await ledger.open({ code: '600519', price: 1550, quantity: 100 })
  await assert.rejects(
    () => ledger.reduce({ code: '600519', price: 1600, quantity: 101 }),
    (error) => error instanceof LedgerError && error.code === 'INSUFFICIENT_QUANTITY',
  )
  assert.equal((await ledger.view('600519')).positions[0].quantity, 100)
  await assert.rejects(
    () => ledger.reduce({ code: '12345', price: 1600, quantity: 10 }),
    (error) => error instanceof LedgerError && error.code === 'INVALID_CODE',
  )
  await rm(dir, { recursive: true, force: true })
})

await check('edit corrects cost and quantity, never the realised side', async () => {
  const dir = await mkdtemp(join(root, 'edit-'))
  const ledger = new StockLedger(join(dir, 'ledger.json'))
  await ledger.open({ code: '000001', price: 10, quantity: 1000, name: '平安银行' })
  await ledger.reduce({ code: '000001', price: 11, quantity: 500 })

  const result = await ledger.edit({ code: '000001', price: 9.5, quantity: 400 })
  assert.equal(result.position.price, 9.5)
  assert.equal(result.position.quantity, 400)
  assert.equal(result.position.realized_pnl, 500)
  assert.equal(result.totals.realized_pnl, 500)

  await assert.rejects(
    () => ledger.edit({ code: '000001', price: 0, quantity: 400 }),
    (error) => error instanceof LedgerError && error.code === 'INVALID_PRICE',
  )
  await assert.rejects(
    () => ledger.edit({ code: '000001', price: 9.5, quantity: 0 }),
    (error) => error instanceof LedgerError && error.code === 'INVALID_QUANTITY',
  )
  await assert.rejects(
    () => ledger.edit({ code: '600000', price: 9.5, quantity: 400 }),
    (error) => error instanceof LedgerError && error.code === 'NOT_FOUND',
  )
  await rm(dir, { recursive: true, force: true })
})

await check('remove deletes a position without touching history or realised P/L', async () => {
  const dir = await mkdtemp(join(root, 'remove-'))
  const ledger = new StockLedger(join(dir, 'ledger.json'))
  await ledger.open({ code: '600519', price: 1500, quantity: 100, name: '贵州茅台' })
  // A closed trade that must survive the remove untouched.
  await ledger.close({ code: '600519', close_price: 1600 })

  await ledger.open({ code: '000001', price: 10, quantity: 1000, name: '平安银行' })
  const result = await ledger.remove({ code: '000001' })
  assert.equal(result.removed, true)
  assert.equal(result.code, '000001')
  assert.equal(result.count, 0)
  const snapshot = await ledger.view()
  assert.equal(snapshot.positions.length, 0)
  assert.equal(snapshot.totals.realized_pnl, 0, 'no realised P/L is booked by a delete')
  const history = await ledger.history()
  assert.equal(history.closed.length, 1, 'the earlier close record is still there')
  assert.equal(history.closed[0].code, '600519')

  await assert.rejects(
    () => ledger.remove({ code: '000001' }),
    (error) => error instanceof LedgerError && error.code === 'NOT_FOUND',
  )
  await assert.rejects(
    () => ledger.remove({ code: '12345' }),
    (error) => error instanceof LedgerError && error.code === 'INVALID_CODE',
  )
  await rm(dir, { recursive: true, force: true })
})

await rm(root, { recursive: true, force: true })

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nall checks passed')
}
