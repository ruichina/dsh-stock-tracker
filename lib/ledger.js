/**
 * Ledger core for dsh-stock-tracker.
 *
 * The file is the single source of truth: `~/.dsh/stock-tracker/ledger.json`.
 * Everything that can be computed from a position (pnl, pnl_pct, totals) is
 * recomputed on read and on write, so a hand-edited ledger cannot leave stale
 * numbers behind — but the persisted file still carries the computed fields.
 *
 * All mutations go through one promise queue per ledger instance and land with
 * a write-temp-then-rename, so two tool calls in flight cannot interleave or
 * truncate the file.
 *
 * @module dsh-stock-tracker/ledger
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** The documented location. `~` means the user profile directory. */
/** The one ledger location; `DSH_STOCK_TRACKER_LEDGER` exists for tests only. */
export const DEFAULT_LEDGER_PATH =
  process.env.DSH_STOCK_TRACKER_LEDGER ?? join(homedir(), '.dsh', 'stock-tracker', 'ledger.json')

/** Bumped only when the on-disk shape changes incompatibly. */
export const LEDGER_VERSION = 1

/** One A-share / fund code is exactly six ASCII digits. */
const CODE_PATTERN = /^\d{6}$/
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/

/** Sanity ceilings that keep a typo from poisoning the totals. */
const MAX_PRICE = 1e7
const MAX_QUANTITY = 1e9
const MAX_NAME_LENGTH = 40

/** A domain error whose message is safe to show the model verbatim. */
export class LedgerError extends Error {
  /**
   * @param {string} message - human-readable, model-facing.
   * @param {string} code - stable machine reason.
   */
  constructor(message, code = 'INVALID_INPUT') {
    super(message)
    this.name = 'LedgerError'
    this.code = code
  }
}

/**
 * Round a finite number to a fixed number of decimals.
 * @param {number} value
 * @param {number} [digits]
 * @returns {number}
 */
export function round(value, digits = 2) {
  if (!Number.isFinite(value)) return 0
  const factor = 10 ** digits
  return Math.round((value + Number.EPSILON) * factor) / factor
}

/**
 * Validate and normalize a 6-digit code.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeCode(value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new LedgerError('code 必填，且必须是 6 位数字（如 "600519"）', 'INVALID_CODE')
  }
  const code = String(value).trim()
  if (!CODE_PATTERN.test(code)) {
    throw new LedgerError(`code 必须是 6 位数字，收到 "${code}"`, 'INVALID_CODE')
  }
  return code
}

/**
 * Validate a price. Numeric strings are accepted because models often send them.
 * @param {unknown} value
 * @param {string} [field]
 * @returns {number}
 */
export function parsePrice(value, field = 'price') {
  const parsed = typeof value === 'number'
    ? value
    : (typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new LedgerError(`${field} 必须是大于 0 的数字`, 'INVALID_PRICE')
  }
  if (parsed > MAX_PRICE) {
    throw new LedgerError(`${field} 看起来不合理（${parsed} > ${MAX_PRICE}）`, 'INVALID_PRICE')
  }
  return round(parsed, 4)
}

/**
 * Validate a share quantity. Whole shares only.
 * @param {unknown} value
 * @returns {number}
 */
export function parseQuantity(value) {
  const parsed = typeof value === 'number'
    ? value
    : (typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN)
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) {
    throw new LedgerError('quantity 必须是大于 0 的整数股数', 'INVALID_QUANTITY')
  }
  if (parsed > MAX_QUANTITY) {
    throw new LedgerError(`quantity 看起来不合理（${parsed} > ${MAX_QUANTITY}）`, 'INVALID_QUANTITY')
  }
  return parsed
}

/**
 * Normalize an optional display name. Empty means "leave whatever is there".
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeName(value) {
  if (typeof value !== 'string') return ''
  const name = value.trim().replace(/\s+/gu, ' ')
  if (name === '') return ''
  if (name.length > MAX_NAME_LENGTH) {
    throw new LedgerError(`name 过长（最多 ${MAX_NAME_LENGTH} 个字符）`, 'INVALID_NAME')
  }
  return name
}

/**
 * PnL against the recorded current price.
 * `pnl_pct` is a percentage number: 1.23 means +1.23 %.
 * @param {{price: number, quantity: number, last_price: number}} position
 * @returns {{pnl: number, pnl_pct: number}}
 */
export function computePnl(position) {
  const price = Number(position.price)
  const last = Number(position.last_price)
  const quantity = Number(position.quantity)
  const pnl = round((last - price) * quantity, 2)
  const pnl_pct = price > 0 ? round(((last - price) / price) * 100, 2) : 0
  return { pnl, pnl_pct }
}

/**
 * The public shape of one position, with pnl computed fresh.
 * @param {object} position
 * @returns {object}
 */
export function materialize(position) {
  const { pnl, pnl_pct } = computePnl(position)
  return {
    code: position.code,
    name: position.name ?? '',
    price: round(Number(position.price), 4),
    quantity: Number(position.quantity),
    last_price: round(Number(position.last_price), 4),
    pnl,
    pnl_pct,
    realized_pnl: round(Number(position.realized_pnl) || 0, 2),
    sold_quantity: Number(position.sold_quantity) || 0,
    opened_at: position.opened_at ?? '',
    updated_at: position.updated_at ?? '',
  }
}

/**
 * Portfolio totals.
 * @param {Array<object>} positions - materialized or raw positions.
 * @returns {{cost: number, market_value: number, pnl: number, pnl_pct: number}}
 */
export function holdDaysOf(openedAt, closedAt) {
  const openedMs = Date.parse(openedAt)
  if (!Number.isFinite(openedMs)) return 0
  return Math.max(1, Math.round((Date.parse(closedAt) - openedMs) / 86_400_000))
}

export function totalsOf(positions) {
  let cost = 0
  let marketValue = 0
  for (const position of positions) {
    const quantity = Number(position.quantity) || 0
    cost += (Number(position.price) || 0) * quantity
    marketValue += (Number(position.last_price) || Number(position.price) || 0) * quantity
  }
  const pnl = round(marketValue - cost, 2)
  const realizedPnl = round(
    positions.reduce((sum, position) => sum + (Number(position.realized_pnl) || 0), 0),
    2,
  )
  return {
    cost: round(cost, 2),
    market_value: round(marketValue, 2),
    pnl,
    pnl_pct: cost > 0 ? round((pnl / cost) * 100, 2) : 0,
    realized_pnl: realizedPnl,
  }
}

/** The fixed risk distance used for a held position's stop price. */
export const STOP_DISTANCE = 0.93

/**
 * Stop price for a held position: 7% below the average cost.
 * @param {object} position
 * @returns {number}
 */
export function stopPrice(position) {
  return round((Number(position.price) || 0) * STOP_DISTANCE, 2)
}

/**
 * How far the current price sits above the stop, in percent of the current price.
 * Negative means the position already broke the stop.
 * @param {object} position
 * @returns {number}
 */
export function stopDistancePct(position) {
  const current = Number(position.last_price) || Number(position.price) || 0
  if (current <= 0) return 0
  return round(((current - stopPrice(position)) / current) * 100, 2)
}

/**
 * The public shape of one closed trade.
 * @param {object} record
 * @returns {object}
 */
export function materializeClosed(record) {
  return {
    code: record.code,
    name: record.name ?? '',
    cost: round(Number(record.cost), 4),
    quantity: Number(record.quantity),
    close_price: round(Number(record.close_price), 4),
    realized_pnl: round(Number(record.realized_pnl), 2),
    realized_pct: round(Number(record.realized_pct), 2),
    opened_at: record.opened_at ?? '',
    closed_at: record.closed_at ?? '',
    hold_days: Math.max(0, Math.round(Number(record.hold_days) || 0)),
  }
}

/**
 * Realized-trade aggregates for the history header.
 * @param {Array<object>} closed
 * @returns {{count: number, realized_pnl_total: number, win_rate: number, avg_hold_days: number, win_count: number}}
 */
export function summarizeClosed(closed = []) {
  const count = closed.length
  let realized = 0
  let wins = 0
  let holdSum = 0
  for (const record of closed) {
    const pnl = Number(record.realized_pnl) || 0
    realized += pnl
    if (pnl > 0) wins += 1
    holdSum += Number(record.hold_days) || 0
  }
  return {
    count,
    realized_pnl_total: round(realized, 2),
    win_rate: count > 0 ? round((wins / count) * 100, 2) : 0,
    avg_hold_days: count > 0 ? round(holdSum / count, 1) : 0,
    win_count: wins,
  }
}

/**
 * Keep only usable closed rows.
 * @param {unknown} raw
 * @returns {object | null}
 */
function sanitizeClosed(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const code = typeof raw.code === 'string' ? raw.code.trim() : ''
  if (!CODE_PATTERN.test(code)) return null
  const cost = Number(raw.cost)
  const quantity = Number(raw.quantity)
  const closePrice = Number(raw.close_price)
  if (!Number.isFinite(cost) || cost <= 0) return null
  if (!Number.isInteger(quantity) || quantity <= 0) return null
  if (!Number.isFinite(closePrice) || closePrice <= 0) return null
  return {
    code,
    name: typeof raw.name === 'string' ? raw.name : '',
    cost,
    quantity,
    close_price: closePrice,
    realized_pnl: round((closePrice - cost) * quantity, 2),
    realized_pct: round(((closePrice - cost) / cost) * 100, 2),
    opened_at: typeof raw.opened_at === 'string' ? raw.opened_at : '',
    closed_at: typeof raw.closed_at === 'string' ? raw.closed_at : '',
    hold_days: Math.max(0, Math.round(Number(raw.hold_days) || 0)),
  }
}

/**
 * Keep only usable rows; a corrupt row must not take the whole ledger down.
 * @param {unknown} raw
 * @returns {object | null}
 */
function sanitizePosition(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const code = typeof raw.code === 'string' ? raw.code.trim() : ''
  if (!CODE_PATTERN.test(code)) return null
  const price = Number(raw.price)
  const quantity = Number(raw.quantity)
  if (!Number.isFinite(price) || price <= 0) return null
  if (!Number.isInteger(quantity) || quantity <= 0) return null
  const last = Number(raw.last_price)
  return {
    code,
    name: typeof raw.name === 'string' ? raw.name : '',
    price,
    quantity,
    last_price: Number.isFinite(last) && last > 0 ? last : price,
    realized_pnl: Number.isFinite(Number(raw.realized_pnl)) ? round(Number(raw.realized_pnl), 2) : 0,
    sold_quantity: Number.isInteger(Number(raw.sold_quantity)) && Number(raw.sold_quantity) > 0
      ? Number(raw.sold_quantity)
      : 0,
    opened_at: typeof raw.opened_at === 'string' ? raw.opened_at : '',
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : '',
  }
}

/** @returns {string} ISO timestamp */
function now() {
  return new Date().toISOString()
}

/**
 * The ledger store. One instance per plugin; safe to share across tools.
 */
export class StockLedger {
  /** @type {string} */
  #file
  /** @type {Promise<unknown>} */
  #queue = Promise.resolve()

  /**
   * @param {string} [file] - override for tests.
   */
  constructor(file = DEFAULT_LEDGER_PATH) {
    this.#file = file
  }

  /** @returns {string} absolute path of the ledger file. */
  get file() {
    return this.#file
  }

  /**
   * Serialize a task behind every earlier task, whether it settled or threw.
   * @template T
   * @param {() => Promise<T>} task
   * @returns {Promise<T>}
   */
  #enqueue(task) {
    const run = this.#queue.then(task, task)
    this.#queue = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * Read and sanitize the ledger. A missing file is an empty ledger, not an error.
   * @returns {Promise<{version: number, updated_at: string|null, positions: object[]}>}
   */
  async #load() {
    let raw
    try {
      raw = await readFile(this.#file, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') {
        return { version: LEDGER_VERSION, updated_at: null, positions: [], closed: [] }
      }
      throw new LedgerError(`读取台账失败：${this.#file}（${error.message}）`, 'READ_FAILED')
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new LedgerError(`台账文件不是合法 JSON：${this.#file}`, 'CORRUPT_LEDGER')
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new LedgerError(`台账文件格式不对（顶层应为对象）：${this.#file}`, 'CORRUPT_LEDGER')
    }
    const rows = Array.isArray(parsed.positions) ? parsed.positions : []
    const closedRows = Array.isArray(parsed.closed) ? parsed.closed : []
    return {
      version: Number.isInteger(parsed.version) ? parsed.version : LEDGER_VERSION,
      updated_at: typeof parsed.updated_at === 'string' ? parsed.updated_at : null,
      positions: rows.map(sanitizePosition).filter((position) => position !== null),
      closed: closedRows.map(sanitizeClosed).filter((record) => record !== null),
    }
  }

  /**
   * Persist atomically: a reader never sees a half-written file.
   * @param {{version: number, updated_at: string|null, positions: object[]}} ledger
   * @returns {Promise<void>}
   */
  async #save(ledger) {
    const payload = `${JSON.stringify({
      version: LEDGER_VERSION,
      updated_at: ledger.updated_at,
      positions: ledger.positions.map((position) => materialize(position)),
      closed: ledger.closed.map((record) => materializeClosed(record)),
    }, null, 2)}\n`
    const temp = `${this.#file}.${process.pid}.${Date.now()}.tmp`
    try {
      await mkdir(dirname(this.#file), { recursive: true })
      await writeFile(temp, payload, 'utf8')
      await rename(temp, this.#file)
    } catch (error) {
      throw new LedgerError(`写入台账失败：${this.#file}（${error.message}）`, 'WRITE_FAILED')
    }
  }

  /**
   * Read the whole ledger, or one code, with pnl computed.
   * @param {string} [code]
   * @returns {Promise<{positions: object[], totals: object, count: number}>}
   */
  async view(code) {
    return this.#enqueue(async () => {
      const ledger = await this.#load()
      const all = ledger.positions.map(materialize)
      const positions = code ? all.filter((position) => position.code === code) : all
      return { positions, totals: totalsOf(positions), count: positions.length }
    })
  }

  /**
   * Record a buy. Re-opening an existing code merges at weighted-average cost.
   * @param {{code: string, price: number, quantity: number, name: string}} input - already validated.
   * @returns {Promise<{created: boolean, position: object, totals: object, count: number}>}
   */
  async open({ code, price, quantity, name }) {
    // Validation lives here, not in the tool and not in the HTTP route: the
    // agent tool and the page's "+" dialog both land on this one method, so a
    // six-digit check can only ever have one implementation.
    const safeCode = normalizeCode(code)
    const safePrice = parsePrice(price)
    const safeQuantity = parseQuantity(quantity)
    const safeName = normalizeName(name)
    return this.#enqueue(async () => {
      const ledger = await this.#load()
      const timestamp = now()
      const index = ledger.positions.findIndex((position) => position.code === safeCode)
      let created = false
      let position

      if (index === -1) {
        position = {
          code: safeCode,
          name: safeName,
          price: safePrice,
          quantity: safeQuantity,
          last_price: price,
          opened_at: timestamp,
          updated_at: timestamp,
        }
        ledger.positions.push(position)
        created = true
      } else {
        const previous = ledger.positions[index]
        const totalQuantity = previous.quantity + safeQuantity
        const averagePrice = (previous.price * previous.quantity + safePrice * safeQuantity) / totalQuantity
        position = {
          ...previous,
          name: safeName || previous.name,
          price: round(averagePrice, 4),
          quantity: totalQuantity,
          last_price: previous.last_price > 0 ? previous.last_price : safePrice,
          updated_at: timestamp,
        }
        ledger.positions[index] = position
      }

      ledger.updated_at = timestamp
      await this.#save(ledger)
      return {
        created,
        position: materialize(position),
        totals: totalsOf(ledger.positions),
        count: ledger.positions.length,
      }
    })
  }

  /**
   * Sell part of a position (减仓) — the "high" leg of a 做T pair. The per-share
   * cost basis stays put; only the sold shares' realised P/L is booked and
   * accumulated on the position, so buying back lower still shows what the
   * round trip actually earned. Selling the whole lot closes the campaign and
   * writes one closed record with every leg's realised P/L folded in.
   */
  async reduce({ code, price, quantity }) {
    const safeCode = normalizeCode(code)
    const safePrice = parsePrice(price)
    const safeQuantity = parseQuantity(quantity)
    return this.#enqueue(async () => {
      const ledger = await this.#load()
      const index = ledger.positions.findIndex((position) => position.code === safeCode)
      if (index === -1) {
        throw new LedgerError(`台账里没有 ${safeCode} 的持仓，无法减仓`, 'NOT_FOUND')
      }
      const previous = ledger.positions[index]
      if (safeQuantity > previous.quantity) {
        throw new LedgerError(
          `减仓 ${safeQuantity} 股超过当前持有的 ${previous.quantity} 股`,
          'INSUFFICIENT_QUANTITY',
        )
      }
      const timestamp = now()
      const realized = (safePrice - previous.price) * safeQuantity
      const accumulated = round((Number(previous.realized_pnl) || 0) + realized, 2)
      const soldTotal = (Number(previous.sold_quantity) || 0) + safeQuantity
      const remaining = previous.quantity - safeQuantity

      if (remaining === 0) {
        const record = {
          code: previous.code,
          name: previous.name ?? '',
          cost: round(Number(previous.price), 4),
          quantity: soldTotal,
          close_price: safePrice,
          realized_pnl: accumulated,
          realized_pct: previous.price > 0
            ? round((accumulated / (previous.price * soldTotal)) * 100, 2)
            : 0,
          opened_at: previous.opened_at ?? '',
          closed_at: timestamp,
          hold_days: holdDaysOf(previous.opened_at, timestamp),
        }
        ledger.positions.splice(index, 1)
        ledger.closed.push(record)
        ledger.updated_at = timestamp
        await this.#save(ledger)
        return {
          closed: true,
          record: materializeClosed(record),
          totals: totalsOf(ledger.positions),
          history: summarizeClosed(ledger.closed.map(materializeClosed)),
          count: ledger.positions.length,
        }
      }

      const position = {
        ...previous,
        quantity: remaining,
        realized_pnl: accumulated,
        sold_quantity: soldTotal,
        updated_at: timestamp,
      }
      ledger.positions[index] = position
      ledger.updated_at = timestamp
      await this.#save(ledger)
      return {
        closed: false,
        position: materialize(position),
        totals: totalsOf(ledger.positions),
        count: ledger.positions.length,
      }
    })
  }

  /**
   * Correct a position's cost or share count (编辑). For fixing a typo: no cash
   * moves, so the realised side is untouched. Use reduce()/close() when shares
   * actually change hands.
   */
  async edit({ code, price, quantity }) {
    const safeCode = normalizeCode(code)
    const safePrice = parsePrice(price)
    const safeQuantity = parseQuantity(quantity)
    return this.#enqueue(async () => {
      const ledger = await this.#load()
      const index = ledger.positions.findIndex((position) => position.code === safeCode)
      if (index === -1) {
        throw new LedgerError(`台账里没有 ${safeCode} 的持仓，无法编辑`, 'NOT_FOUND')
      }
      const timestamp = now()
      const position = {
        ...ledger.positions[index],
        price: safePrice,
        quantity: safeQuantity,
        updated_at: timestamp,
      }
      ledger.positions[index] = position
      ledger.updated_at = timestamp
      await this.#save(ledger)
      return {
        position: materialize(position),
        totals: totalsOf(ledger.positions),
        count: ledger.positions.length,
      }
    })
  }

    /**
   * Write current prices for existing positions in one atomic save.
   * Unknown codes are returned in `missing`, never created.
   * @param {Array<{code: string, price: number, name?: string}>} entries
   * @returns {Promise<{updated: object[], missing: string[], totals: object}>}
   */
  async applyPrices(entries) {
    return this.#enqueue(async () => {
      const ledger = await this.#load()
      const byCode = new Map(ledger.positions.map((position) => [position.code, position]))
      const timestamp = now()
      const updated = []
      const missing = []

      for (const entry of entries) {
        const position = byCode.get(entry.code)
        if (!position) {
          missing.push(entry.code)
          continue
        }
        position.last_price = entry.price
        if (entry.name && !position.name) position.name = entry.name
        position.updated_at = timestamp
        updated.push(position)
      }

      if (updated.length > 0) {
        ledger.updated_at = timestamp
        await this.#save(ledger)
      }
      return {
        updated: updated.map(materialize),
        missing,
        totals: totalsOf(ledger.positions),
      }
    })
  }

  /**
   * Close a held position at a given price and move it to the history.
   * The same method backs both the `stock_close` tool and the /close route.
   * @param {{code: string, close_price: number}} input
   * @returns {Promise<{record: object, totals: object, history: object}>}
   */
  async close({ code, close_price }) {
    return this.#enqueue(async () => {
      const normalized = normalizeCode(code)
      const price = parsePrice(close_price)
      const ledger = await this.#load()
      const index = ledger.positions.findIndex((position) => position.code === normalized)
      if (index === -1) {
        throw new LedgerError(`台账里没有 ${normalized} 的持仓，无法清仓`, 'NOT_FOUND')
      }
      const position = ledger.positions[index]
      const quantity = Number(position.quantity)
      const cost = round(Number(position.price), 4)
      const closedAt = now()
      const openedMs = Date.parse(position.opened_at)
      const holdDays = Number.isFinite(openedMs)
        ? Math.max(1, Math.round((Date.parse(closedAt) - openedMs) / 86_400_000))
        : 0
      const record = {
        code: normalized,
        name: position.name,
        cost,
        quantity,
        close_price: price,
        realized_pnl: round((price - cost) * quantity + (Number(position.realized_pnl) || 0), 2),
        realized_pct: round(((price - cost) / cost) * 100, 2),
        opened_at: position.opened_at ?? '',
        closed_at: closedAt,
        hold_days: holdDays,
      }
      ledger.positions.splice(index, 1)
      ledger.closed.push(record)
      ledger.updated_at = closedAt
      await this.#save(ledger)
      return {
        record: materializeClosed(record),
        totals: totalsOf(ledger.positions),
        history: summarizeClosed(ledger.closed),
      }
    })
  }

  /**
   * Delete a position outright — no close record, no realised P/L. This is for
   * removing a mistaken or no-longer-tracked row, and is deliberately distinct
   * from close()/reduce(), which settle the trade into history. The page's
   * 「删除」 button and the `stock_remove` tool both call this one method.
   * @param {{code: string}} input
   * @returns {Promise<{removed: boolean, code: string, totals: object, count: number}>}
   */
  async remove({ code }) {
    const safeCode = normalizeCode(code)
    return this.#enqueue(async () => {
      const ledger = await this.#load()
      const index = ledger.positions.findIndex((position) => position.code === safeCode)
      if (index === -1) {
        throw new LedgerError(`台账里没有 ${safeCode} 的持仓，无法删除`, 'NOT_FOUND')
      }
      ledger.positions.splice(index, 1)
      ledger.updated_at = now()
      await this.#save(ledger)
      return {
        removed: true,
        code: safeCode,
        totals: totalsOf(ledger.positions),
        count: ledger.positions.length,
      }
    })
  }

  /**
   * Closed trades (newest first) plus their aggregates. Passing a month
   * ("YYYY-MM") narrows both the rows and the aggregates, so the page never has
   * to re-implement the win-rate math to show "this month".
   * @param {{ month?: string }} [filter]
   * @returns {Promise<{closed: object[], summary: object, months: string[]}>}
   */
  async history(filter = {}) {
    const month = filter?.month === undefined || filter.month === null
      ? ''
      : String(filter.month).trim()
    if (month !== '' && !MONTH_PATTERN.test(month)) {
      throw new LedgerError('month 必须是 YYYY-MM，例如 "2026-12"', 'INVALID_MONTH')
    }
    return this.#enqueue(async () => {
      const ledger = await this.#load()
      const all = ledger.closed
        .map(materializeClosed)
        .sort((left, right) => String(right.closed_at).localeCompare(String(left.closed_at)))
      const months = [...new Set(all.map((row) => String(row.closed_at).slice(0, 7)))]
        .filter((value) => /^\d{4}-\d{2}$/.test(value))
        .sort((left, right) => right.localeCompare(left))
      const closed = month === '' ? all : all.filter((row) => String(row.closed_at).startsWith(month))
      return { closed, summary: summarizeClosed(closed), months }
    })
  }
}
