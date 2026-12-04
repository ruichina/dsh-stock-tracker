/**
 * Quote lookup for A-share codes, with no third-party dependency.
 *
 * Primary source: Eastmoney's public quote endpoint (UTF-8 JSON, price scaled by
 * the per-instrument decimal count). Fallback: Tencent's `qt.gtimg.cn` line
 * protocol (GBK text). Both are public, keyless endpoints; either can rate-limit
 * or change without notice, which is why a failed refresh always tells the caller
 * to pass an explicit price instead.
 *
 * @module dsh-stock-tracker/quotes
 */
import { Buffer } from 'node:buffer'

/** Per-request ceiling; a hanging quote must not hold a tool call open. */
const DEFAULT_TIMEOUT_MS = 8000

/** Identify as an ordinary browser: these endpoints reject some bare clients. */
const REQUEST_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
  Accept: '*/*',
}

/** Sina answers only to a finance.sina referer; otherwise it returns "Kinsoku jikou desu!". */
const SINA_HEADERS = { ...REQUEST_HEADERS, Referer: 'https://finance.sina.com.cn' }

/** A quote failure whose message is safe to show the model. */
export class QuoteError extends Error {
  /**
   * @param {string} message
   * @param {string} [code]
   */
  constructor(message, code = 'QUOTE_UNAVAILABLE') {
    super(message)
    this.name = 'QuoteError'
    this.code = code
  }
}

/**
 * Eastmoney market id: 1 is Shanghai, 0 covers Shenzhen and Beijing.
 * @param {string} code
 * @returns {string}
 */
function eastmoneyMarket(code) {
  return /^[569]/.test(code) ? '1' : '0'
}

/**
 * Tencent symbol prefix (`sh` / `sz` / `bj`).
 * @param {string} code
 * @returns {string}
 */
function tencentPrefix(code) {
  if (/^[69]/.test(code)) return 'sh'
  if (/^[03]/.test(code)) return 'sz'
  if (/^[48]/.test(code)) return 'bj'
  return 'sh'
}

/**
 * @param {string} code
 * @param {number} timeoutMs
 * @returns {Promise<{code: string, name: string, price: number}>}
 */
async function fromEastmoney(code, timeoutMs) {
  const url = 'https://push2.eastmoney.com/api/qt/stock/get'
    + `?secid=${eastmoneyMarket(code)}.${code}&fields=f43,f57,f58,f59`
  const response = await fetch(url, {
    headers: REQUEST_HEADERS,
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const payload = await response.json()
  const data = payload?.data
  if (!data || typeof data !== 'object') throw new Error('接口未返回该代码')
  const raw = data.f43
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new Error('价格字段无效（可能停牌或代码不存在）')
  }
  const decimals = Number.isInteger(data.f59) && data.f59 >= 0 && data.f59 <= 6 ? data.f59 : 2
  const price = raw / (10 ** decimals)
  if (!Number.isFinite(price) || price <= 0) throw new Error('价格字段无效（可能停牌）')
  return {
    code,
    name: typeof data.f58 === 'string' ? data.f58.trim() : '',
    price,
  }
}

/**
 * @param {string} code
 * @param {number} timeoutMs
 * @returns {Promise<{code: string, name: string, price: number}>}
 */
async function fromTencent(code, timeoutMs) {
  const response = await fetch(`https://qt.gtimg.cn/q=${tencentPrefix(code)}${code}`, {
    headers: REQUEST_HEADERS,
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const body = new TextDecoder('gbk').decode(Buffer.from(await response.arrayBuffer()))
  const match = /="([^"]*)"/u.exec(body)
  if (!match) throw new Error('响应无法解析')
  const fields = match[1].split('~')
  const price = Number(fields[3])
  if (!Number.isFinite(price) || price <= 0) throw new Error('价格字段无效（可能停牌）')
  return {
    code,
    name: typeof fields[1] === 'string' ? fields[1].trim() : '',
    price,
  }
}

/**
 * Sina snapshot (`hq.sinajs.cn`). It answers only when a page Referer is sent,
 * otherwise it returns "Kinsoku jikou desu!".
 * @param {string} code
 * @param {number} timeoutMs
 * @returns {Promise<{code: string, name: string, price: number}>}
 */
async function fromSina(code, timeoutMs) {
  const response = await fetch(`https://hq.sinajs.cn/list=${tencentPrefix(code)}${code}`, {
    headers: SINA_HEADERS,
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const body = new TextDecoder('gbk').decode(Buffer.from(await response.arrayBuffer()))
  const match = /="([^"]*)"/u.exec(body)
  if (!match) throw new Error('响应无法解析')
  const fields = match[1].split(',')
  const price = Number(fields[3])
  if (!Number.isFinite(price) || price <= 0) throw new Error('价格字段无效（可能停牌）')
  return {
    code,
    name: typeof fields[0] === 'string' ? fields[0].trim() : '',
    price,
  }
}

/**
 * Fetch the latest price for one 6-digit code.
 * Tencent first, Sina second (both are public snapshots with no key),
 * Eastmoney last.
 * @param {string} code - already validated 6-digit code.
 * @param {{timeoutMs?: number}} [options]
 * @returns {Promise<{code: string, name: string, price: number, source: string}>}
 * @throws {QuoteError}
 */
export async function fetchQuote(code, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS
  const attempts = []
  for (const [source, lookup] of [['tencent', fromTencent], ['sina', fromSina], ['eastmoney', fromEastmoney]]) {
    try {
      const quote = await lookup(code, timeoutMs)
      return { ...quote, source }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      attempts.push(`${source}: ${reason}`)
    }
  }
  throw new QuoteError(
    `无法获取 ${code} 的行情（${attempts.join('；')}）。`
    + '可以改用 stock_refresh 显式传入 price 手动更新。',
  )
}
