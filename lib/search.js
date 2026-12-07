/**
 * Stock lookup for the page's manual-add form.
 *
 * Tencent's public smartbox endpoint answers a free-text query with the stocks
 * whose code, name or pinyin initials match, so one query covers all three
 * entry styles ("600519", "茅台", "gzmt"). The response is an ASCII line with
 * `\uXXXX` escapes inside `v_hint="..."`: `sh~600519~\u8d35\u5dde\u8305\u53f0~gzmt~GP-A`,
 * several hits separated by `^`. The endpoint is keyless and needs a browser
 * referer; it can rate-limit or change without notice, which is why a failed
 * search tells the caller to type the six-digit code instead.
 *
 * @module dsh-stock-tracker/search
 */

/** Per-request ceiling; typing must not hold a request open for long. */
const DEFAULT_TIMEOUT_MS = 6000

/** A suggestion list longer than this is not useful in a 340px dialog. */
export const MAX_RESULTS = 10

const ENDPOINT = 'https://smartbox.gtimg.cn/s3/'

/** These endpoints reject some bare clients, so identify as an ordinary browser. */
const REQUEST_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://gu.qq.com/',
  Accept: '*/*',
}

/** Markets the ledger can hold; a fund (LOF/ETF) or index is not a position. */
const MARKETS = new Set(['sh', 'sz', 'bj'])

/** A lookup failure whose message is safe to show the model or the page. */
export class SearchError extends Error {
  /**
   * @param {string} message
   * @param {string} [code]
   */
  constructor(message, code = 'SEARCH_UNAVAILABLE') {
    super(message)
    this.name = 'SearchError'
    this.code = code
  }
}

/**
 * Undo the `\uXXXX` escaping smartbox uses for Chinese names.
 * @param {string} text
 * @returns {string}
 */
export function decodeEscaped(text) {
  return String(text ?? '').replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
}

/**
 * Parse one smartbox line into the rows the page lists.
 *
 * Only A-shares (`GP-A`) with a six-digit code survive; a query like "000001"
 * also matches the Shanghai Composite (`ZS`), which must not become a holding.
 * @param {string} text raw response line
 * @param {number} [limit]
 * @returns {Array<{code: string, name: string, pinyin: string, market: string}>}
 */
export function parseSmartbox(text, limit = MAX_RESULTS) {
  const match = /v_hint="([^"]*)"/.exec(String(text ?? ''))
  if (match === null || match[1] === '' || match[1] === 'N') return []
  const seen = new Set()
  const rows = []
  for (const chunk of match[1].split('^')) {
    const parts = chunk.split('~')
    const market = (parts[0] ?? '').trim()
    const code = (parts[1] ?? '').trim()
    const name = decodeEscaped(parts[2]).trim()
    const pinyin = (parts[3] ?? '').trim()
    const type = (parts[4] ?? '').trim()
    if (type !== 'GP-A') continue
    if (!/^\d{6}$/.test(code)) continue
    if (!MARKETS.has(market)) continue
    if (seen.has(code)) continue
    seen.add(code)
    rows.push({ code, name, pinyin, market })
    if (rows.length >= limit) break
  }
  return rows
}

/**
 * Search A-share stocks by code, name or pinyin initials.
 * @param {string} query free text from the page
 * @param {{limit?: number, timeoutMs?: number}} [options]
 * @returns {Promise<Array<{code: string, name: string, pinyin: string, market: string}>>}
 */
export async function searchStocks(query, options = {}) {
  const text = String(query ?? '').trim()
  if (text === '') return []
  if (text.length > 32) throw new SearchError('搜索词太长（最多 32 个字符）', 'INVALID_INPUT')
  const limit = Number.isInteger(options.limit) && options.limit > 0
    ? Math.min(options.limit, MAX_RESULTS)
    : MAX_RESULTS
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS
  const url = `${ENDPOINT}?q=${encodeURIComponent(text)}&t=gp`
  let response
  try {
    response = await fetch(url, {
      headers: REQUEST_HEADERS,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new SearchError(`搜索接口不可用（${reason}），可以直接输入 6 位代码添加。`, 'SEARCH_UNAVAILABLE')
  }
  if (!response.ok) {
    throw new SearchError(`搜索接口返回 HTTP ${response.status}，可以直接输入 6 位代码添加。`, 'SEARCH_UNAVAILABLE')
  }
  let body = ''
  try {
    body = await response.text()
  } catch (error) {
    throw new SearchError(
      `搜索响应读取失败（${error instanceof Error ? error.message : String(error)}），可以直接输入 6 位代码添加。`,
      'SEARCH_UNAVAILABLE',
    )
  }
  return parseSmartbox(body, limit)
}
