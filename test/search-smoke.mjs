/**
 * Search smoke: the manual-add dialog's lookup parser.
 *
 * `lib/search.js` turns Tencent smartbox's `v_hint="..."` line into the rows the
 * dialog lists. The response is `\uXXXX`-escaped ASCII, `^`-separated, with a
 * leading market and a trailing instrument type; only six-digit A-shares may
 * survive, otherwise a query like "000001" would offer the Shanghai Composite
 * as a holding. This test pins the parser and the HTTP shape without the live
 * endpoint.
 */
import assert from 'node:assert/strict'
import { decodeEscaped, parseSmartbox, searchStocks } from '../lib/search.js'

// Real capture from the endpoint: "gzmt" (pinyin initials) finds 贵州茅台.
const GZMT = 'v_hint="sh~600519~\\u8d35\\u5dde\\u8305\\u53f0~gzmt~GP-A"'

assert.equal(decodeEscaped('\\u8d35\\u5dde\\u8305\\u53f0'), '贵州茅台')
assert.equal(decodeEscaped('gzmt'), 'gzmt')

const single = parseSmartbox(GZMT)
assert.deepEqual(single, [{ code: '600519', name: '贵州茅台', pinyin: 'gzmt', market: 'sh' }])

// An index row (ZS) and a LOF next to the A-share must be dropped.
const mixed = 'v_hint="sh~000001~\\u4e0a\\u8bc1\\u6307\\u6570~szzs~ZS'
  + '^sz~000001~\\u5e73\\u5b89\\u94f6\\u884c~payh~GP-A'
  + '^sz~161725~\\u62db\\u5546\\u4e2d\\u8bc1\\u767d\\u9152\\u6307\\u6570A~zszzbjzsa~LOF"'
assert.deepEqual(parseSmartbox(mixed), [{ code: '000001', name: '平安银行', pinyin: 'payh', market: 'sz' }])

// Unknown markets and duplicate codes are skipped.
const dirty = 'v_hint="hk~00700~\\u817e\\u8baf~tx~GP-A'
  + '^sz~000001~\\u5e73\\u5b89\\u94f6\\u884c~payh~GP-A'
  + '^sz~000001~\\u91cd\\u590d~cf~GP-A"'
assert.deepEqual(parseSmartbox(dirty).map((item) => item.code), ['000001'])

// No hits: smartbox answers an empty hint (or a bare N).
assert.deepEqual(parseSmartbox('v_hint=""'), [])
assert.deepEqual(parseSmartbox('v_hint="N"'), [])
assert.deepEqual(parseSmartbox(''), [])

// Limits apply after filtering and keep the endpoint's own order.
const many = 'v_hint="'
  + Array.from({ length: 12 }, (_, index) => `sz~${String(200000 + index)}~n${index}~p${index}~GP-A`).join('^')
  + '"'
assert.equal(parseSmartbox(many).length, 10)
assert.equal(parseSmartbox(many, 3).length, 3)
assert.deepEqual(parseSmartbox(many, 3).map((item) => item.code), ['200000', '200001', '200002'])

// HTTP shape: the query is URL-encoded, the A-share filter is sent, and a
// failed endpoint becomes a message that tells the user to type the code.
const realFetch = globalThis.fetch
const seen = []
globalThis.fetch = async (url) => {
  seen.push(String(url))
  return { ok: true, status: 200, text: () => Promise.resolve(GZMT) }
}
try {
  assert.deepEqual(await searchStocks('   '), [])
  const found = await searchStocks('茅台')
  assert.equal(found.length, 1)
  assert.equal(found[0].code, '600519')
  assert.equal(seen.length, 1)
  assert.match(seen[0], /smartbox\.gtimg\.cn\/s3\/\?q=%E8%8C%85%E5%8F%B0&t=gp$/)

  globalThis.fetch = async () => {
    throw new Error('offline')
  }
  await assert.rejects(() => searchStocks('gzmt'), (error) => {
    assert.equal(error.name, 'SearchError')
    assert.equal(error.code, 'SEARCH_UNAVAILABLE')
    assert.match(error.message, /6 位代码/)
    return true
  })

  globalThis.fetch = async () => ({ ok: false, status: 429, text: () => Promise.resolve('') })
  await assert.rejects(() => searchStocks('gzmt'), /HTTP 429/)
} finally {
  globalThis.fetch = realFetch
}

console.log('search smoke: parser + http shape ok')
