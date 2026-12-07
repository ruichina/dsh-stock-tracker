process.env.DSH_STOCK_TRACKER_CACHE_TTL = '0'
/**
 * Host-half smoke test for the settings-page route.
 *
 * `index.js` imports `@deepseek-ai/dsh-tools` (a peer provided by the running
 * Host), so this test stubs that specifier through a custom loader hook and
 * then drives `apply()` with a fake Cordis context. It proves two things the
 * live check cannot isolate: the route is registered under the path the page
 * fetches, and the response envelope matches what the page unwraps.
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'
import { findSchemastery } from './support/schemastery-hook.mjs'

const schemasteryPath = findSchemastery()
if (schemasteryPath === null) throw new Error('测试需要 profile 里已安装的 schemastery')
const schemasteryUrl = pathToFileURL(schemasteryPath).href

const stub = `
export function defineTool(options) { return options }
`
// A data: URL is a legal ESM module, so the real @deepseek-ai/dsh-tools never loads.
const hookSource = `
const STUB = ${JSON.stringify(stub)}
export async function resolve(specifier, context, next) {
  if (specifier === '@deepseek-ai/dsh-tools') {
    return { url: 'data:text/javascript;base64,' + Buffer.from(STUB).toString('base64'), shortCircuit: true }
  }
  if (specifier === 'schemastery') {
    return { url: ${JSON.stringify(schemasteryUrl)}, shortCircuit: true }
  }
  return next(specifier, context)
}
`
const { writeFile } = await import('node:fs/promises')
const hookPath = join(tmpdir(), `dsh-stock-tracker-hook-${process.pid}.mjs`)
await writeFile(hookPath, hookSource, 'utf8')
register(new URL(`file://${hookPath}`))

const dir = await mkdtemp(join(tmpdir(), 'dsh-stock-tracker-route-'))
// Set before the import: the ledger path is resolved once, at module load.
process.env.DSH_STOCK_TRACKER_LEDGER = join(dir, 'ledger.json')
process.env.DSH_STOCK_TRACKER_SETTINGS = join(dir, 'settings.json')

const { apply } = await import('../index.js')
const { StockLedger } = await import('../lib/ledger.js')


function fakeResponse(url) {
  if (url.includes('smartbox.gtimg.cn')) {
    // The suggestion endpoint answers an ASCII line with \uXXXX escapes.
    const line = 'v_hint="sh~600519~\\u8d35\\u5dde\\u8305\\u53f0~gzmt~GP-A'
      + '^sz~000001~\\u5e73\\u5b89\\u94f6\\u884c~payh~GP-A'
      + '^sh~000001~\\u4e0a\\u8bc1\\u6307\\u6570~szzs~ZS"'
    return { ok: true, status: 200, text: () => Promise.resolve(line) }
  }
  const body = url.includes('stock/get')
    ? { data: { f43: 1120, f57: '600519', f58: '贵州茅台', f59: 2 } }
    : url.includes('ulist.np')
    ? { data: { diff: [{ f2: 2.1, f3: 0.44, f12: 'DJIA', f14: '道琼斯' }] } }
    : url.includes('fflow')
      ? { data: { klines: [1, 2, 3, 4, 5, 6].map((day) => `2026-12-0${day},12000000,0,0,0,0`) } }
      : url.includes('kline/get')
        ? {
          data: {
            klines: Array.from({ length: 40 }, (_, index) => {
              const close = 90 + index * 0.5
              return `2026-10-${String((index % 28) + 1).padStart(2, '0')},${close},${close},${close},${close},1000,${20000000}`
            }),
          },
        }
        : url.includes('datacenter')
          ? { result: { data: [{ TOTALOPERATEREVETZ: 21.5, PARENTNETPROFITTZ: 33.2, ROEJQ: 19.4 }] } }
          : { data: { list: [] } }
  return { ok: true, status: 200, json: () => Promise.resolve(body) }
}

/**
 * Install the fake quote/network stub for one section and return its undo.
 *
 * `open` and the page's `/open` route take one live quote right after a buy, so
 * every section that writes a position pins the price it expects to be marked
 * with; any other request still falls through to `fakeResponse`.
 * @param {Record<string, number>} prices
 * @returns {() => void}
 */
function stubQuotes(prices = {}) {
  const real = globalThis.fetch
  globalThis.fetch = async (url) => {
    const text = String(url)
    const code = text.includes('push2.eastmoney.com/api/qt/stock/get')
      ? text.match(/(\d{6})/g)?.pop()
      : undefined
    if (code !== undefined && prices[code] !== undefined) {
      const body = { data: { f43: Math.round(prices[code] * 100), f57: code, f58: '测试股', f59: 2 } }
      return { ok: true, status: 200, json: () => Promise.resolve(body) }
    }
    return fakeResponse(text)
  }
  return () => {
    globalThis.fetch = real
  }
}

const routes = []
const tools = []
const ctx = {
  effect(fn) {
    return fn()
  },
  inject(_services, fn) {
    fn({ get: (name) => (name === 'connection' ? { fetch: { register: (route) => (routes.push(route), () => {}) } } : undefined) })
  },
  tools: { register: (definition) => (tools.push(definition), () => {}) },
  logger: { info() {}, warn() {}, debug() {}, error() {} },
}

apply(ctx)

assert.equal(tools.length, 11, 'eleven tools register')
assert.deepEqual(
  tools.map((tool) => tool.name).sort(),
  ['ledger_view', 'market_view', 'stock_calibrate', 'stock_close', 'stock_edit', 'stock_open', 'stock_reduce', 'stock_refresh', 'stock_remove', 'stock_review', 'stock_scan'],
)
assert.equal(routes.length, 16, 'every page route registers')
assert.ok(routes.find((item) => item.path === '/api/dsh-stock-tracker/remove'), 'remove route is registered')
const route = routes.find((item) => item.path === '/api/dsh-stock-tracker/ledger')
assert.ok(routes.find((item) => item.path === '/api/dsh-stock-tracker/review'), 'review route is registered')
assert.deepEqual(
  routes.find((item) => item.path === '/api/dsh-stock-tracker/market')?.methods,
  ['GET', 'POST'],
  'the market route answers the page POST as well as a plain GET',
)
assert.ok(route, 'ledger route is registered')
assert.equal(route.path, '/api/dsh-stock-tracker/ledger')
assert.deepEqual(route.methods, ['POST'])
assert.equal(route.requestBody, 'buffered')

const response = await route.fetch(new Request('http://localhost/api/dsh-stock-tracker/ledger', { method: 'POST' }))
assert.equal(response.status, 200)
assert.match(response.headers.get('content-type'), /application\/json/)
const payload = await response.json()
assert.equal(payload.ok, true)
assert.deepEqual(payload.value.positions, [])
assert.deepEqual(payload.value.totals, {
  cost: 0,
  market_value: 0,
  pnl: 0,
  pnl_pct: 0,
  realized_pnl: 0,
  max_position_pct: 0,
})
assert.equal(payload.value.count, 0)
assert.equal(typeof payload.value.ledger_path, 'string')
assert.match(payload.value.ledger_path, /ledger\.json$/)

// Refresh the ledger through the tools, then the same route must reflect it.
const open = tools.find((tool) => tool.name === 'stock_open')
// A buy is recorded at its cost basis and immediately marked at the live quote,
// so the row opens with 成本 1500 / 现价 1512.34 instead of a flat 0.00%.
let restoreQuotes = stubQuotes({ 600519: 1512.34 })
const opened = await open.execute({ code: '600519', price: 1500, quantity: 100, name: '贵州茅台' })
restoreQuotes()
assert.equal(opened.ok, true)
assert.equal(opened.price, 1500, 'the cost basis stays the buy price')
assert.equal(opened.last_price, 1512.34, 'open marks the new row with one live quote')
assert.equal(opened.pnl, 1234)
assert.equal(opened.pnl_pct, 0.82)
const refresh = tools.find((tool) => tool.name === 'stock_refresh')
await refresh.execute({ code: '600519', price: 1613 })

const after = await (await route.fetch(new Request('http://localhost/x', { method: 'POST' }))).json()
assert.equal(after.value.count, 1)
assert.equal(after.value.positions[0].pnl, 11300)
assert.equal(after.value.totals.pnl_pct, 7.53)

// A dead quote server never fails the write: the row keeps the entry price.
const realOffline = globalThis.fetch
globalThis.fetch = () => Promise.reject(new Error('offline'))
const offlineOpen = await open.execute({ code: '600036', price: 30, quantity: 100, name: '招商银行' })
globalThis.fetch = realOffline
assert.equal(offlineOpen.ok, true, 'a failed quote does not fail the buy')
assert.equal(offlineOpen.price, 30)
assert.equal(offlineOpen.last_price, 30, 'the fallback is the entry price')
await tools.find((tool) => tool.name === 'stock_remove').execute({ code: '600036' })

// /positions/levels answers one plan per code: 建仓 / 加仓 / 清仓 价位.
const levelsRoute = routes.find((item) => item.path === '/api/dsh-stock-tracker/positions/levels')
assert.ok(levelsRoute, 'positions/levels route registers')
const levelsResponse = await levelsRoute.fetch(new Request('http://localhost/api/dsh-stock-tracker/positions/levels', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ codes: ['600519', '600519', 'bad'] }),
}))
const levelsPayload = await levelsResponse.json()
assert.equal(levelsPayload.ok, true)
const plan = levelsPayload.value.items['600519']
assert.ok(plan, 'the held code gets a plan')
assert.ok(plan.price > 0 && plan.trial > 0 && plan.add1 > 0 && plan.clear_price > 0)
assert.ok(plan.trial < plan.price, '建仓价 sits below the current price')
assert.ok(plan.add1 < plan.trial, '加仓价 sits below the 建仓价')
assert.equal(plan.cost_stop, 1395, '成本 × 0.93 是硬止损')
assert.ok(plan.clear_price >= plan.structure_stop, '清仓价不弱于结构止损')
assert.ok(plan.clear_price >= plan.cost_stop, '清仓价不弱于成本硬止损')
assert.ok(plan.reduce > 0, '减仓价来自上方最近的平台高点')
assert.equal(typeof plan.t.suitable, 'boolean', 'T 判定由 Host 给出')
assert.ok(plan.swing_pct >= 1.2 && plan.swing_pct <= 6, '振幅 clamp 在 1.2–6%')
assert.ok(plan.t.reason.length > 0, 'T 判定带理由')
assert.equal(Object.keys(levelsPayload.value.items).length, 1, 'duplicate and malformed codes collapse')

// /close and /history must agree with the tool, and /scan must report an
// unconfigured quote source instead of inventing prices.
const closeRoute = routes.find((item) => item.path === '/api/dsh-stock-tracker/close')
const historyRoute = routes.find((item) => item.path === '/api/dsh-stock-tracker/history')
const scanRoute = routes.find((item) => item.path === '/api/dsh-stock-tracker/scan')
assert.ok(closeRoute && historyRoute && scanRoute, 'close/history/scan routes register')
assert.ok(routes.find((item) => item.path === '/api/dsh-stock-tracker/calibrate'), 'calibrate route registers')

const crossSite = (url) => new Request(url, {
  method: 'POST',
  headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
})
const forbidden = await closeRoute.fetch(crossSite('http://localhost/x'))
assert.equal(forbidden.status, 403)

const fakeRequest = (body) => ({
  method: 'POST',
  headers: new Headers({ origin: 'http://localhost', host: 'localhost' }),
  json: async () => body,
})
const closed = await (await closeRoute.fetch(fakeRequest({ code: '600519', close_price: 1600 }))).json()
assert.equal(closed.ok, true)
assert.equal(closed.value.record.realized_pnl, 10000)
assert.equal(closed.value.record.realized_pct, 6.67)
assert.equal(closed.value.record.quantity, 100)
assert.equal(closed.value.record.hold_days >= 1, true)
assert.deepEqual(closed.value.totals, { cost: 0, market_value: 0, pnl: 0, pnl_pct: 0, realized_pnl: 0 })
assert.equal(closed.value.history.count, 1)
assert.equal(closed.value.history.win_rate, 100)

// /remove deletes a row outright: no history entry, no realised P/L, and the
// cross-site fence applies like every other write route.
const removeRoute = routes.find((item) => item.path === '/api/dsh-stock-tracker/remove')
assert.ok(removeRoute, 'remove route registers')
assert.equal((await removeRoute.fetch(crossSite('http://localhost/x'))).status, 403)
await new StockLedger(process.env.DSH_STOCK_TRACKER_LEDGER)
  .open({ code: '600519', price: 1600, quantity: 100, name: '贵州茅台' })
const removed = await (await removeRoute.fetch(fakeRequest({ code: '600519' }))).json()
assert.equal(removed.ok, true)
assert.equal(removed.value.removed, true)
assert.equal(removed.value.code, '600519')
assert.equal(removed.value.count, 0)
const afterRemove = await (await historyRoute.fetch(fakeRequest({}))).json()
assert.equal(afterRemove.value.summary.count, 1, 'remove does not write a new history row')

const emptied = await (await route.fetch(new Request('http://localhost/x', { method: 'POST' }))).json()
assert.equal(emptied.value.count, 0)

// Cross-site writes are refused; the page's own POST is allowed.
// stock_open does and reject cross-site writes.
const openRoute = routes.find((item) => item.path === '/api/dsh-stock-tracker/open')
assert.ok(openRoute, 'open route registers')
restoreQuotes = stubQuotes({ 600519: 1200, 600036: 30.5, '000001': 12.19 })
const openForbidden = await openRoute.fetch(crossSite('http://localhost/x'))
assert.equal(openForbidden.status, 403)
// A same-origin POST whose Request implementation hides Host still passes,
// while an Origin from another site is always refused.
const siteOnly = await openRoute.fetch({
  method: 'POST',
  headers: new Headers({ origin: 'http://127.0.0.1:6051', 'sec-fetch-site': 'same-origin' }),
  json: async () => ({ code: '600519', price: 100, quantity: 10 }),
})
assert.equal(siteOnly.status, 200)
const labelledCrossSite = await openRoute.fetch({
  method: 'POST',
  headers: new Headers({ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }),
  json: async () => ({ code: '600519', price: 100, quantity: 10 }),
})
assert.equal(labelledCrossSite.status, 403)
// No browser label at all: allowed, because it cannot be a cross-site page fetch.
const unlabelled = await openRoute.fetch({
  method: 'POST',
  headers: new Headers({}),
  json: async () => ({ code: '600036', price: 30, quantity: 100 }),
})
assert.equal(unlabelled.status, 200)

const pageOpen = await (await openRoute.fetch(fakeRequest({
  code: '000001', name: '平安银行', price: 11.5, quantity: 1000,
}))).json()
assert.equal(pageOpen.ok, true)
assert.equal(pageOpen.value.created, true)
assert.equal(pageOpen.value.position.code, '000001')
assert.equal(pageOpen.value.position.last_price, 12.19, 'the page add is marked live too')
const badOpen = await (await openRoute.fetch(fakeRequest({ code: '12345', price: 11, quantity: 100 }))).json()
assert.equal(badOpen.ok, false)
const afterPageOpen = await (await route.fetch(new Request('http://localhost/x', { method: 'POST' }))).json()
assert.equal(afterPageOpen.value.count, 3)
restoreQuotes()

const historyPayload = await (await historyRoute.fetch(new Request('http://localhost/x', { method: 'POST' }))).json()
assert.equal(historyPayload.value.closed.length, 1)
assert.equal(historyPayload.value.closed[0].code, '600519')
assert.equal(historyPayload.value.summary.realized_pnl_total, 10000)
assert.ok(Array.isArray(historyPayload.value.months), 'month options come back with the history')

const historyThisMonth = await (await historyRoute.fetch(fakeRequest({
  month: historyPayload.value.closed[0].closed_at.slice(0, 7),
}))).json()
assert.equal(historyThisMonth.value.closed.length, 1, 'the month filter keeps this month')
const historyBadMonth = await (await historyRoute.fetch(fakeRequest({ month: '2026-13' }))).json()
assert.equal(historyBadMonth.ok, false, 'a malformed month is rejected')

// Live analysis of a held position: cross-site POST is refused, the page's
// own POST comes back with a verdict and its evidence.
const analyzeRoute = routes.find((item) => item.path === '/api/dsh-stock-tracker/analyze')
assert.ok(analyzeRoute, 'analyze route registers')
const crossAnalyze = await analyzeRoute.fetch(new Request('http://localhost/api/dsh-stock-tracker/analyze', {
  method: 'POST',
  headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
  body: JSON.stringify({ code: '600519' }),
}))
assert.equal(crossAnalyze.status, 403, 'cross-site analysis is refused')

restoreQuotes = stubQuotes({ 600519: 1616 })
const reopened = await (await openRoute.fetch(new Request('http://localhost/x', {
  method: 'POST',
  body: JSON.stringify({ code: '600519', price: 1600, quantity: 100 }),
}))).json()
restoreQuotes()
assert.equal(reopened.ok, true, 'reopens a position for the analysis probe')

const realFetch = globalThis.fetch
globalThis.fetch = async (url) => fakeResponse(String(url))
try {
  const analysisPayload = await (await analyzeRoute.fetch(new Request('http://localhost/x', {
    method: 'POST',
    body: JSON.stringify({ code: '600519' }),
  }))).json()
  assert.equal(analysisPayload.ok, true, 'analysis succeeds')
  const verdict = analysisPayload.value.verdict
  assert.ok(['open', 'add', 'hold', 'watch', 'reduce', 'close'].includes(verdict.action), verdict.action)
  assert.equal(typeof verdict.action_label, 'string')
  assert.ok(verdict.reasons.length > 0)
  assert.ok(verdict.risks.length > 0)
  assert.ok(analysisPayload.value.scores.trend >= 0)
  assert.equal(typeof analysisPayload.value.levels.stop, 'number')
  assert.ok(analysisPayload.value.tPlan, 'analysis carries the T plan')
  assert.ok(analysisPayload.value.tPlan.buy_price < analysisPayload.value.price)

  // Manual-add lookup: the query form lists A-shares only (the Shanghai
  // Composite hit is a ZS row and must not become a holding), and the code
  // form answers the same stock's latest quote for the price prefill.
  const searchRoute = routes.find((item) => item.path === '/api/dsh-stock-tracker/search')
  assert.ok(searchRoute, 'search route registers')
  assert.deepEqual(searchRoute.methods, ['POST'])
  const searched = await (await searchRoute.fetch(new Request('http://localhost/x', {
    method: 'POST',
    body: JSON.stringify({ query: 'gzmt' }),
  }))).json()
  assert.equal(searched.ok, true, 'search succeeds')
  assert.deepEqual(
    searched.value.items.map((item) => `${item.code}:${item.name}:${item.market}`),
    ['600519:贵州茅台:sh', '000001:平安银行:sz'],
  )
  const quoteForAdd = await (await searchRoute.fetch(new Request('http://localhost/x', {
    method: 'POST',
    body: JSON.stringify({ code: '600519' }),
  }))).json()
  assert.equal(quoteForAdd.ok, true, 'quote lookup succeeds')
  assert.deepEqual(quoteForAdd.value.items[0], { code: '600519', name: '贵州茅台', price: 11.2 })
  const blankSearch = await (await searchRoute.fetch(new Request('http://localhost/x', {
    method: 'POST',
    body: JSON.stringify({ query: '   ' }),
  }))).json()
  assert.deepEqual(blankSearch.value.items, [], 'a blank query lists nothing')
} finally {
  globalThis.fetch = realFetch
}

const { saveSettings } = await import('../lib/settings.js')
saveSettings({ provider: 'tushare', tushareToken: '' })
const scanPayload = await (await scanRoute.fetch(new Request('http://localhost/x', { method: 'POST' }))).json()
assert.equal(scanPayload.ok, true)
assert.equal(scanPayload.value.unconfigured, true)
assert.deepEqual(scanPayload.value.candidates, [])
assert.match(scanPayload.value.message, /未配置行情源/)
const scanHeldPayload = await (await scanRoute.fetch(fakeRequest({ exclude_held: true }))).json()
assert.equal(scanHeldPayload.value.unconfigured, true, 'exclude_held reaches the route')

// The page's own refresh goes through the same refreshPositions() as the tool.
const refreshRoute = routes.find((item) => item.path === '/api/dsh-stock-tracker/refresh')
assert.ok(refreshRoute, 'refresh route registers')
const crossRefresh = await refreshRoute.fetch(new Request('http://localhost/api/dsh-stock-tracker/refresh', {
  method: 'POST',
  headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
}))
assert.equal(crossRefresh.status, 403, 'cross-site refresh is refused')
const realFetchRefresh = globalThis.fetch
globalThis.fetch = async (url) => fakeResponse(String(url))
try {
  const refreshed = await (await refreshRoute.fetch(new Request('http://localhost/x', { method: 'POST' }))).json()
  assert.equal(refreshed.ok, true, 'refresh succeeds')
} finally {
  globalThis.fetch = realFetchRefresh
}

const tool = tools.find((item) => item.name === 'stock_close')
assert.ok(tool, 'stock_close tool registers')
const missingTool = await tool.execute({ code: '300750', close_price: 100 })
assert.equal(missingTool.ok, false)

// Every top-level key the /scan envelope can carry must be declared by the
// stock_scan tool, or runtime schema validation rejects the call before the
// model ever sees the answer (this caught a missing `filtered`).
const scanTool = tools.find((item) => item.name === 'stock_scan')
assert.ok(scanTool, 'stock_scan tool registers')
const scanProperties = Object.keys(scanTool.output.schema.properties)
for (const key of [
  'ok', 'market', 'board', 'board_note', 'provider', 'credential', 'limit', 'scanned_at',
  'counts', 'global', 'candidates', 'filtered', 'warnings', 'scoring', 'disclaimer', 'error',
]) {
  assert.ok(scanProperties.includes(key), `stock_scan output schema declares "${key}"`)
}

// The same guard for stock_calibrate: its payload carries everything
// saveCalibration() persists, including the file format version.
const calibrateTool = tools.find((item) => item.name === 'stock_calibrate')
assert.ok(calibrateTool, 'stock_calibrate tool registers')
const calibrateProperties = Object.keys(calibrateTool.output.schema.properties)
for (const key of [
  'ok', 'version', 'computed_at', 'horizon', 'windows', 'sample', 'universe', 'sampled',
  'usable', 'factors', 'weights', 'failures', 'factors_path', 'error',
]) {
  assert.ok(calibrateProperties.includes(key), `stock_calibrate output schema declares "${key}"`)
}

await rm(dir, { recursive: true, force: true })
await rm(hookPath, { force: true })
// /reduce and /edit share the ledger methods with stock_reduce / stock_edit.
const reduceRoute = routes.find((item) => item.path === '/api/dsh-stock-tracker/reduce')
const editRoute = routes.find((item) => item.path === '/api/dsh-stock-tracker/edit')
assert.ok(reduceRoute && editRoute, 'reduce/edit routes register')

await openRoute.fetch(fakeRequest({ code: '600519', name: '贵州茅台', price: 100, quantity: 200, name2: null }))
const reduceForbidden = await reduceRoute.fetch(crossSite('http://localhost/x'))
assert.equal(reduceForbidden.status, 403, 'cross-site reduce is refused')

const overSell = await (await reduceRoute.fetch(fakeRequest({ code: '600519', price: 120, quantity: 999 }))).json()
assert.equal(overSell.ok, false)
assert.equal(overSell.error.code, 'INSUFFICIENT_QUANTITY')
assert.match(overSell.error.message, /超过当前持有/)

const reduced = await (await reduceRoute.fetch(fakeRequest({ code: '600519', price: 120, quantity: 50 }))).json()
assert.equal(reduced.ok, true)
assert.equal(reduced.value.closed, false)
assert.equal(reduced.value.position.quantity, 150)
assert.equal(reduced.value.position.price, 100)
assert.equal(reduced.value.position.realized_pnl, 1000)
assert.equal(reduced.value.totals.realized_pnl, 1000)

const editForbidden = await editRoute.fetch(crossSite('http://localhost/x'))
assert.equal(editForbidden.status, 403, 'cross-site edit is refused')
const edited = await (await editRoute.fetch(fakeRequest({ code: '600519', price: 95.5, quantity: 150 }))).json()
assert.equal(edited.ok, true)
assert.equal(edited.value.position.price, 95.5)
assert.equal(edited.value.position.realized_pnl, 1000)
const badEdit = await (await editRoute.fetch(fakeRequest({ code: '600519', price: 0, quantity: 150 }))).json()
assert.equal(badEdit.ok, false)
assert.equal(badEdit.error.code, 'INVALID_PRICE')

// Tool parity: stock_reduce books the same numbers the route does.
const reduceTool = tools.find((item) => item.name === 'stock_reduce')
const toolResult = await reduceTool.execute({ code: '600519', price: 130, quantity: 50 })
assert.equal(toolResult.ok, true)
assert.equal(toolResult.position.quantity, 100)
assert.equal(toolResult.position.realized_pnl, 2725)
const editTool = tools.find((item) => item.name === 'stock_edit')
const toolEdit = await editTool.execute({ code: '600519', price: 99, quantity: 100 })
assert.equal(toolEdit.ok, true)
assert.equal(toolEdit.position.price, 99)
const missing = await reduceTool.execute({ code: '600000', price: 10, quantity: 1 })
assert.equal(missing.ok, false)
assert.match(String(missing.error), /没有 600000 的持仓/)

console.log('host route smoke: 52 checks failed 0 — ok')
