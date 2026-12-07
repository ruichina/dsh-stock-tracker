/**
 * dsh-stock-tracker — host-only DSH plugin.
 *
 * Five agent tools over one local ledger (`~/.dsh/stock-tracker/ledger.json`):
 * - `stock_open` records a buy, merging a repeated code at weighted-average cost.
 * - `stock_refresh` writes a new current price (explicit, or fetched), then
 *   recomputes pnl / pnl_pct.
 * - `ledger_view` reads the ledger with pnl / pnl_pct / portfolio totals.
 * - `stock_close` sells a whole position into the history with realized pnl.
 * - `stock_scan` ranks main-board candidates: the board filter and the
 *   0-2 scoring for capital / trend / catalyst / performance / global all run
 *   here, never in a prompt.
 *
 * Every response is computed server-side: callers never do the arithmetic and
 * never see a stored pnl that disagrees with its price fields. The quote-source
 * credential is a Host settings field (`lib/settings.js`): it stays on this
 * machine and is never a tool parameter or part of a tool result.
 *
 * The Web settings page (`client.js`) is read-only: it fetches this module's
 * `/ledger` route and renders whatever it gets back, so the page can never
 * disagree with what the tools see.
 *
 * @module dsh-stock-tracker
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  DEFAULT_LEDGER_PATH,
  LedgerError,
  StockLedger,
  normalizeCode,
  normalizeName,
  parsePrice,
  parseQuantity,
  stopDistancePct,
  stopPrice,
} from './lib/ledger.js'
import { fetchQuote } from './lib/quotes.js'
import { searchStocks } from './lib/search.js'
import { normalizeHorizon, reviewScanHistory } from './lib/review-store.js'
import { marketSnapshot } from './lib/market.js'
import {
  Config,
  isQuoteSourceConfigured,
  publicSettings,
  resolveSettings,
  saveSettings,
} from './lib/settings.js'
import { calibrateFromUniverse, scan } from './lib/scan.js'
import { factorsPath, saveCalibration } from './lib/factor-store.js'
import { analyzeStock, positionPlan } from './lib/analyze.js'

export { Config }

export const name = 'dsh-stock-tracker'

/** Only the tool registry is needed; nothing here touches the UI. */
export const inject = ['tools']

/** One shared store: its mutation queue is what keeps concurrent calls safe. */
const ledger = new StockLedger(DEFAULT_LEDGER_PATH)

/** Tool results are JSON text: exact numbers, no prose the model has to parse. */
function renderJson(_args, value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

/** Prefix of the read-only Web API that `client.js` reads the page from. */
const API_PREFIX = '/api/dsh-stock-tracker'

/** One JSON envelope for the page: `{ ok: true, value }` or `{ ok: false, error }`. */
function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'application/json; charset=utf-8',
    },
  })
}

/**
 * Turn a domain error into the tool's own `ok:false` payload.
 * Unexpected errors are logged and reported without a stack trace.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {unknown} error
 * @returns {{ok: false, error: string}}
 */
function failure(ctx, error) {
  if (error instanceof LedgerError) return { ok: false, error: error.message }
  ctx.logger?.warn?.('dsh-stock-tracker: %s', error instanceof Error ? error.stack ?? error.message : String(error))
  return { ok: false, error: error instanceof Error ? error.message : String(error) }
}

/**
 * Add the single-position weight to portfolio totals.
 * @param {{market_value: number}} totals
 * @param {Array<object>} positions
 * @returns {object}
 */
function totalsWithWeight(totals, positions) {
  let largest = 0
  for (const position of positions) {
    const price = Number(position.last_price) || Number(position.price) || 0
    const value = price * (Number(position.quantity) || 0)
    if (value > largest) largest = value
  }
  return {
    ...totals,
    max_position_pct: totals.market_value > 0 ? Math.round((largest / totals.market_value) * 10000) / 100 : 0,
  }
}

/** Shared output property: a stable reason the caller can branch on. */
const ERROR_PROP = { type: 'string' }

/** Shared output property: absolute path of the ledger file. */
const LEDGER_PATH_PROP = { type: 'string' }

/**
 * Register the three tools. Called once per row lifetime.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
/**
 * Reads a JSON body from whichever request object the fetch registry hands
 * over: a WHATWG `Request`, a Node `IncomingMessage`, or a pre-parsed value.
 */
async function readJsonBody(request) {
  if (request === undefined || request === null) return {}
  const parse = (text) => {
    const trimmed = String(text ?? '').trim()
    if (trimmed === '') return {}
    try {
      return JSON.parse(trimmed)
    } catch {
      throw new LedgerError('请求体不是合法 JSON', 'BAD_BODY')
    }
  }
  if (typeof request.json === 'function') {
    try {
      return await request.json()
    } catch (error) {
      if (error instanceof SyntaxError) return {}
      throw error
    }
  }
  if (typeof request.on === 'function') {
    const chunks = []
    await new Promise((resolve, reject) => {
      request.on('data', (chunk) => {
        chunks.push(chunk)
        if (Buffer.concat(chunks).length > 65536) reject(new Error('请求体超过 64KB'))
      })
      request.on('end', resolve)
      request.on('error', reject)
    })
    return parse(Buffer.concat(chunks).toString('utf8'))
  }
  if (typeof request.text === 'function') return parse(await request.text())
  return {}
}
/** Rejects a settings write unless it comes from the page's own origin. */
/** Set by apply() so a refused write leaves a trace in the Host log. */
let logWarn = () => {}

/**
 * Reject writes that a browser labels as coming from another site. Sec-Fetch-Site
 * is the one header every modern browser sets on a fetch/XHR and no page can
 * forge, so it is the deciding signal; Origin is logged for diagnosis but not
 * trusted on its own (containers may send "null", and a same-origin POST is
 * allowed to omit it entirely).
 * @param {any} request
 * @returns {boolean}
 */
function sameOrigin(request) {
  const headers = request?.headers
  const read = (name) => (typeof headers?.get === 'function' ? headers.get(name) : headers?.[name])
  const site = read('sec-fetch-site')
  if (site === undefined || site === null || site === '') {
    // No browser label: a same-origin form post or a non-browser client. The
    // route still sits behind the app's own auth cookie, so allow it.
    return true
  }
  if (site === 'same-origin' || site === 'none' || site === 'same-site') return true
  logWarn?.(
    `拒绝了跨站写入：sec-fetch-site=${site} origin=${read('origin')} host=${read('host')} url=${request?.url}`,
  )
  return false
}

/**
 * One implementation of "refresh the ledger's prices", shared by the
 * stock_refresh tool and the page's /refresh route, so both always agree on
 * validation, partial failures and the shape of the answer.
 * @param {import('./lib/ledger.js').StockLedger} target
 * @param {{ code?: unknown, price?: unknown }} input
 */
async function refreshPositions(target, { code, price } = {}) {
  const hasCode = code !== undefined && code !== null && String(code).trim() !== ''
  const hasPrice = price !== undefined && price !== null && String(price).trim() !== ''

  if (hasPrice && !hasCode) {
    throw new LedgerError('传入 price 时必须同时传 code，否则不知道该更新哪个持仓', 'INVALID_INPUT')
  }

  const snapshot = await target.view()

  if (hasCode && hasPrice) {
    const safeCode = normalizeCode(code)
    const safePrice = parsePrice(price)
    if (!snapshot.positions.some((position) => position.code === safeCode)) {
      throw new LedgerError(`台账里没有 ${safeCode}，请先用 stock_open 建仓`, 'NOT_FOUND')
    }
    const applied = await target.applyPrices([{ code: safeCode, price: safePrice }])
    return {
      ok: true,
      updated: applied.updated,
      totals: applied.totals,
      failures: [],
      count: applied.updated.length,
      ledger_path: target.file,
    }
  }

  if (hasCode) {
    const safeCode = normalizeCode(code)
    if (!snapshot.positions.some((position) => position.code === safeCode)) {
      throw new LedgerError(`台账里没有 ${safeCode}，请先用 stock_open 建仓`, 'NOT_FOUND')
    }
    const quote = await fetchQuote(safeCode)
    const applied = await target.applyPrices([{ code: safeCode, price: quote.price, name: quote.name }])
    return {
      ok: true,
      updated: applied.updated,
      totals: applied.totals,
      failures: [],
      count: applied.updated.length,
      ledger_path: target.file,
    }
  }

  if (snapshot.positions.length === 0) {
    return {
      ok: true,
      updated: [],
      totals: snapshot.totals,
      failures: [],
      count: 0,
      ledger_path: target.file,
    }
  }

  const entries = []
  const failures = []
  for (const position of snapshot.positions) {
    try {
      const quote = await fetchQuote(position.code)
      entries.push({ code: position.code, price: quote.price, name: quote.name })
    } catch (error) {
      failures.push({
        code: position.code,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  const applied = await target.applyPrices(entries)
  const result = {
    ok: failures.length === 0,
    updated: applied.updated,
    totals: applied.totals,
    failures,
    count: applied.updated.length,
    ledger_path: target.file,
  }
  if (failures.length > 0) {
    result.error = `${failures.length}/${snapshot.positions.length} 个代码行情获取失败；成功项已写入`
  }
  return result
}

/**
 * Take one live quote right after a buy and store it as the position's current
 * price, so a freshly added row does not open with 现价 === 成本 and a flat
 * 0.00%. The buy price remains the cost basis; only last_price moves.
 *
 * A quote server that is down, slow or does not know the code must never fail
 * the write: the position keeps its entry price and the caller still gets its
 * receipt. Returns the refreshed row, or null when the lookup failed.
 * @param {import('./lib/ledger.js').StockLedger} target
 * @param {string} code
 * @returns {Promise<object | null>}
 */
async function syncNewPosition(target, code) {
  try {
    // Shorter than a refresh: the write is already durable, this is just the
    // marking price, and three sources at 4s each still fit the tool timeout.
    const quote = await fetchQuote(code, { timeoutMs: 4000 })
    const applied = await target.applyPrices([{ code, price: quote.price, name: quote.name }])
    return applied.updated[0] ?? null
  } catch (error) {
    logWarn(`建仓后取 ${code} 行情失败，沿用买入价作现价：${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

export function apply(ctx, config) {
  logWarn = (message) => {
    try { ctx.logger?.warn?.('dsh-stock-tracker: %s', message) } catch { /* logging must never break a write */ }
  }
  ctx.effect(() => {
    const disposers = []

    disposers.push(ctx.tools.register(defineTool({
      name: 'stock_open',
      description:
        '记录一笔 A 股买入到本地台账（~/.dsh/stock-tracker/ledger.json）。code 必须是 6 位数字字符串；'
        + '同一代码再次 stock_open 会按成交量加权平均成本合并，不会产生重复持仓。'
        + '建仓成功后会立刻取一次实时行情作为现价（取不到时退回买入价），已有仓位再加仓时现价保持不变，因此返回值里的 pnl / pnl_pct '
        + '始终是相对台账当前现价算好的。',
      parameters: {
        code: {
          type: 'string',
          description: '6 位股票代码，如 "600519"、"000001"（必须带前导零）。',
          required: true,
        },
        price: {
          type: 'number',
          description: '买入价（每股，大于 0）。',
          required: true,
        },
        quantity: {
          type: 'integer',
          description: '买入股数（正整数，单位是股，不是手）。',
          required: true,
        },
        name: {
          type: 'string',
          description: '可选：股票名称，如「贵州茅台」。不传时保持已有名称；新建仓时可以留空，之后刷新行情大多能自动补全。',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            created: { type: 'boolean' },
            code: { type: 'string' },
            name: { type: 'string' },
            price: { type: 'number' },
            quantity: { type: 'integer' },
            last_price: { type: 'number' },
            pnl: { type: 'number' },
            pnl_pct: { type: 'number' },
            position_count: { type: 'integer' },
            totals: { type: 'json' },
            ledger_path: LEDGER_PATH_PROP,
            error: ERROR_PROP,
          },
        },
        render: renderJson,
      },
      timeoutMs: 15000,
      execute: async (args) => {
        try {
          const code = normalizeCode(args?.code)
          const price = parsePrice(args?.price)
          const quantity = parseQuantity(args?.quantity)
          const displayName = normalizeName(args?.name)
          const result = await ledger.open({ code, price, quantity, name: displayName })
          const position = (await syncNewPosition(ledger, result.position.code)) ?? result.position
          const snapshot = await ledger.view()
          return {
            ok: true,
            created: result.created,
            code: position.code,
            name: position.name,
            price: position.price,
            quantity: position.quantity,
            last_price: position.last_price,
            pnl: position.pnl,
            pnl_pct: position.pnl_pct,
            position_count: snapshot.count,
            totals: snapshot.totals,
            ledger_path: ledger.file,
          }
        } catch (error) {
          return failure(ctx, error)
        }
      },
    })))

    disposers.push(ctx.tools.register(defineTool({
      name: 'stock_reduce',
      description:
        '减仓：卖出一部分已有持仓，用于做T的高抛。成本均价不变，只把这一笔的已实现盈亏'
        + '（(price - 成本均价) × quantity）累加到持仓上，之后再低价买回（stock_open）就能看出这轮 T 到底赚没赚。'
        + '卖出数量必须为正整数且不超过当前持有；卖光时自动转成一条历史记录（含累计已实现盈亏）。'
        + '和网页持仓表里的「减仓」按钮调用同一个 ledger.reduce() 方法。',
      parameters: {
        code: {
          type: 'string',
          description: '6 位股票代码，如 "600519"、"000001"（必须带前导零）。',
          required: true,
        },
        price: {
          type: 'number',
          description: '卖出价（每股，大于 0）。',
          required: true,
        },
        quantity: {
          type: 'integer',
          description: '卖出股数（正整数，单位是股；不能超过当前持有）。',
          required: true,
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            closed: { type: 'boolean' },
            position: { type: 'json' },
            record: { type: 'json' },
            totals: { type: 'json' },
            history: { type: 'json' },
            ledger_path: LEDGER_PATH_PROP,
            error: ERROR_PROP,
          },
        },
        render: renderJson,
      },
      execute: async (args) => {
        try {
          const result = await ledger.reduce({
            code: args?.code,
            price: args?.price,
            quantity: args?.quantity,
          })
          return {
            ok: true,
            closed: result.closed,
            position: result.position,
            record: result.record,
            totals: result.totals,
            history: result.history,
            ledger_path: ledger.file,
          }
        } catch (error) {
          return failure(ctx, error)
        }
      },
    })))

    disposers.push(ctx.tools.register(defineTool({
      name: 'stock_edit',
      description:
        '编辑已有持仓的成本价与股数，用于修正录入错误（不动现金，也不影响已实现盈亏）。'
        + '止损价（成本 × 0.93）随后续计算自动跟着新成本走。'
        + '该代码没有持仓时返回明确错误。和网页持仓表里的「编辑」按钮调用同一个 ledger.edit() 方法。',
      parameters: {
        code: {
          type: 'string',
          description: '6 位股票代码，如 "600519"、"000001"（必须带前导零）。',
          required: true,
        },
        price: {
          type: 'number',
          description: '修正后的成本价（每股，大于 0）。',
          required: true,
        },
        quantity: {
          type: 'integer',
          description: '修正后的持股数（正整数，单位是股）。',
          required: true,
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            position: { type: 'json' },
            totals: { type: 'json' },
            ledger_path: LEDGER_PATH_PROP,
            error: ERROR_PROP,
          },
        },
        render: renderJson,
      },
      execute: async (args) => {
        try {
          const result = await ledger.edit({
            code: args?.code,
            price: args?.price,
            quantity: args?.quantity,
          })
          return {
            ok: true,
            position: result.position,
            totals: result.totals,
            ledger_path: ledger.file,
          }
        } catch (error) {
          return failure(ctx, error)
        }
      },
    })))

    disposers.push(ctx.tools.register(defineTool({
      name: 'stock_refresh',
      description:
        '刷新台账中持仓的现价并重算 pnl / pnl_pct。传了 price 就直接用该价格（离线手动更新）；'
        + '没传 price 就联网抓最新行情（腾讯，失败回退新浪、再回退东方财富）。code 省略时刷新全部持仓。'
        + '部分代码抓取失败时 ok 为 false，但成功的价格已经写入，failures 列出失败项（只重试 failures 里的 code 即可）。'
        + '注意：手动传入的 price 会被之后不带 price 的联网刷新覆盖。'
        + '只更新已存在的持仓，不会新建；新仓位请用 stock_open。',
      parameters: {
        code: {
          type: 'string',
          description: '可选：只刷新这个 6 位代码。省略时刷新台账里的全部持仓。',
        },
        price: {
          type: 'number',
          description: '可选：现价（每股，大于 0）。传了就不再联网，且必须同时传 code。',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            updated: { type: 'json' },
            totals: { type: 'json' },
            failures: { type: 'json' },
            count: { type: 'integer' },
            ledger_path: LEDGER_PATH_PROP,
            error: ERROR_PROP,
          },
        },
        render: renderJson,
      },
      timeoutMs: 60000,
      execute: async (args) => {
        try {
          return await refreshPositions(ledger, { code: args?.code, price: args?.price })
        } catch (error) {
          return failure(ctx, error)
        }
      },
    })))

    disposers.push(ctx.tools.register(defineTool({
      name: 'ledger_view',
      description:
        '查看本地股票台账：每条持仓的代码、名称、成本价、股数、现价、pnl、pnl_pct，以及组合合计'
        + '（cost 总成本、market_value 总市值、pnl 总盈亏、pnl_pct 总收益率）。'
        + 'pnl / pnl_pct 由服务端按台账现价现算（pnl_pct 是百分比数值，1 表示 1%）。可选 code 只看单只，此时 totals 也只统计这一只。',
      parameters: {
        code: {
          type: 'string',
          description: '可选：只看这个 6 位代码。',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            positions: { type: 'json' },
            totals: { type: 'json' },
            count: { type: 'integer' },
            ledger_path: LEDGER_PATH_PROP,
            error: ERROR_PROP,
          },
        },
        render: renderJson,
      },
      timeoutMs: 15000,
      execute: async (args) => {
        try {
          const rawCode = args?.code
          const hasCode = rawCode !== undefined && rawCode !== null && String(rawCode).trim() !== ''
          const code = hasCode ? normalizeCode(rawCode) : undefined
          const snapshot = await ledger.view(code)
          if (code && snapshot.count === 0) {
            throw new LedgerError(`台账里没有 ${code}`, 'NOT_FOUND')
          }
          return {
            ok: true,
            positions: snapshot.positions,
            totals: snapshot.totals,
            count: snapshot.count,
            ledger_path: ledger.file,
          }
        } catch (error) {
          return failure(ctx, error)
        }
      },
    })))

    disposers.push(ctx.tools.register(defineTool({
      name: 'stock_scan',
      description:
        '扫描 A 股主板候选并给出服务端评分，只返回主板股票。'
        + 'market 固定为 main_board：实现在内部只保留沪深主板（600/601/603/605、000/001/002/003），'
        + '创业板 300/301 与科创板 688/689 由服务端代码过滤，调用方不需要也不应该自己再筛一遍。'
        + '打分全部在服务端完成，且是绝对口径：趋势 0.30、资金 0.25、业绩 0.20、催化 0.15、外盘 0.10 五个维度各按固定规则打 0–2 分（资金看主力净流入占成交额、趋势看收盘与 MA5/MA20 排列、业绩看营收/净利同比与 ROE），加权后 ×5 得 0–10 的 score_total；横截面因子（16 个：MAD 去极值、行业与市值中性化、Z-score 后合成）只在 ±0.5 内做微调，并在 penalties 里写明，因此同一只票跨日跨池可比；一票否决与扣分：外盘弱势（0 分）扣 1 分，近 30 天有减持/问询/解禁公告时评分封顶 5 分；催化分级：回购、业绩预告（预增/预盈/扭亏/业绩快报）记满分，普通公告与互动易回复最多 1 分；分档：≥8 且资金 ≥1、外盘不为 0 才是建仓，6.5–7.9 是观察待回踩（每条都给出明确的试仓价触发条件），5–6.4 是弱观察（不挂买单），低于 5 分直接剔除、不进列表；业绩维度在增速之外还叠加候选池内的 PE/PB 分位并对扣非率偏低的利润打折；'
        + 'scores/reasons 是折回来的资金、趋势、催化、业绩、外盘五个 0–2 分维度，每一项都带理由；'
        + '每条候选还带 composite_z 与 relative_heat（当日池内相对热度百分位，仅供参考、不参与定分）、evidence（各维度原始因子值）、events（近 30 天公告的正负面事件）、'
        + 'levels（试仓/加仓/减仓/止损价位，锚在 MA5/MA10/MA20、20 日平台高低点与 2×ATR 上）与 level_anchors（每个价位的锚定依据）、trigger（该档位的触发条件）、penalties（扣分与封顶说明）、sizing（该档位的仓位建议，试仓比例/加仓上限/单票封顶）、atr_pct 与 distance_note（现价距试仓价的距离提示）、detail.opportunity 与 detail.risk，以及是否命中持仓；'
        + '因子权重来自 stock_calibrate 的 Rank IC/ICIR 校准（factor_weights.source 标明 calibrated/equal/stale），'
        + '行情凭证只存在本机设置里，不会出现在参数或返回值中。'
        + '返回的 candidates 已按总分降序，扫描时间、数据源、各市场原始覆盖数、外盘快照也一并返回。',
      parameters: {
        market: {
          type: 'string',
          enum: ['main_board'],
          description: '只支持 main_board（沪深主板）。创业板/科创板会被服务端过滤，不会出现在结果里。',
          required: true,
        },
        limit: {
          type: 'integer',
          description: '可选：返回候选条数（1–30，默认取本机设置里的 limit）。',
        },
        exclude_held: {
          type: 'boolean',
          description: '可选：true 时只返回台账里没有持仓的股票（默认 false，持仓的候选会带 held 标记）。',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            market: { type: 'string' },
            board: { type: 'string' },
            board_note: { type: 'string' },
            provider: { type: 'string' },
            credential: { type: 'string' },
            limit: { type: 'integer' },
            exclude_held: { type: 'boolean' },
            scanned_at: { type: 'string' },
            counts: { type: 'json' },
            global: { type: 'json' },
            candidates: { type: 'json' },
            filtered: { type: 'json' },
            factor_weights: { type: 'json' },
            warnings: { type: 'json' },
            scoring: { type: 'json' },
            disclaimer: { type: 'string' },
            error: ERROR_PROP,
          },
        },
        render: renderJson,
      },
      timeoutMs: 120000,
      execute: async (args) => {
        try {
          const market = String(args?.market ?? '')
          if (market !== 'main_board') {
            throw new LedgerError(`只支持 market=main_board，收到 "${market}"`, 'BAD_MARKET')
          }
          const settings = resolveSettings(config)
          const limit = args?.limit === undefined
            ? undefined
            : Math.max(1, Math.min(30, Math.trunc(Number(args.limit))))
          const snapshot = await ledger.view()
          return await scan({
            settings,
            limit,
            holdings: snapshot.positions,
            excludeHeld: args?.exclude_held === true,
            cacheTtlMs: settings.cacheTtlMs,
          })
        } catch (error) {
          return failure(ctx, error)
        }
      },
    })))


    disposers.push(ctx.tools.register(defineTool({
      name: 'stock_calibrate',
      description:
        '用历史 Rank IC / ICIR 校准因子权重，结果存到本机台账目录的 factors.json，之后的 stock_scan 自动采用。'
        + '做法：从实时候选池抽样 N 只主板股票，拉各自日线，按 5 日（可调）前向收益逐窗口算每个因子的秩相关系数，'
        + '再按 ICIR 归一化成权重。只有日线类因子能被校准（涨幅、均线、距高点、成交额、ATR、振幅），'
        + '基本面因子取价格类权重的平均值。校准超过 30 天后扫描会自动回落等权。',
      parameters: {
        sample: { type: 'integer', description: '可选：抽样只数，20–80，默认 60。越大越稳、越慢。' },
        horizon: { type: 'integer', description: '可选：前向收益天数，3–20，默认 5。' },
        windows: { type: 'integer', description: '可选：窗口个数，4–20，默认 10。' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            version: { type: 'integer' },
            computed_at: { type: 'string' },
            horizon: { type: 'integer' },
            windows: { type: 'integer' },
            sample: { type: 'integer' },
            universe: { type: 'integer' },
            sampled: { type: 'integer' },
            usable: { type: 'integer' },
            factors: { type: 'json' },
            weights: { type: 'json' },
            failures: { type: 'json' },
            factors_path: { type: 'string' },
            error: ERROR_PROP,
          },
        },
        render: renderJson,
      },
      timeoutMs: 240000,
      execute: async (args) => {
        try {
          const settings = resolveSettings(config)
          const result = await calibrateFromUniverse({
            settings,
            sample: args?.sample,
            horizon: args?.horizon,
            windows: args?.windows,
          })
          const saved = await saveCalibration(result)
          return { ok: true, ...saved, factors_path: factorsPath() }
        } catch (error) {
          return failure(ctx, error)
        }
      },
    })))

    disposers.push(ctx.tools.register(defineTool({
      name: 'stock_review',
      description:
        '复盘：把历史上「建仓档」的推荐按前向收益统计一遍，看评分模型到底准不准。'
        + '每次 stock_scan 跑完都会把 tier = open 的候选留痕（代码、日期、评分、池内相对热度、建议试仓价、止损价、行业），'
        + '这份记录只记建仓档——弱观察档写着「不挂买单」，不该算进胜率。'
        + '这里回看 horizon 个交易日，给出每条的 forward_pct，并与沪深300 同期涨跌对照得到 excess_pct（超额收益）；'
        + 'summary 里有命中率及其 Wilson 95% 区间、平均收益、盈亏比、平均超额与超额胜率、'
        + 'by_bucket（≥8 / 7–8 / 6.5–7 / <6.5 四段的平均前向收益，用来检查分数是否单调）与 '
        + 'multi_horizon（5/10/20 日三个周期的样本数、平均收益、胜率）；'
        + '对照基准取不到时相应字段为 null，不会编数字。没有留痕记录时返回 count 0。',
      parameters: {
        horizon: {
          type: 'integer',
          description: '可选：前向收益天数（3–20，默认 5）。',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            horizon: { type: 'integer' },
            records: { type: 'json' },
            summary: { type: 'json' },
            error: ERROR_PROP,
          },
        },
        render: renderJson,
      },
      execute: async (args) => {
        try {
          const horizon = normalizeHorizon(args?.horizon)
          const result = await reviewScanHistory({ horizon })
          return { ok: true, horizon, records: result.records, summary: result.summary }
        } catch (error) {
          return failure(ctx, error)
        }
      },
    })))

    disposers.push(ctx.tools.register(defineTool({
      name: 'market_view',
      description:
        '给一份 A 股大盘研判，结论先行。'
        + '定性只有五档：强势上攻 / 震荡偏强 / 震荡偏弱 / 弱势调整 / 恐慌杀跌。'
        + '分析标的固定为：核心指数 上证指数、沪深300、中证1000；深证成指仅作参考；'
        + '创业板指与科创50 只作情绪参考，不展开任何个股推荐。'
        + '五个维度按固定顺序输出：①趋势（相对 MA5/MA10/MA20/MA60 的位置、均线排列、距 60 日高低点）'
        + '②量能（两市成交额、较前一日放量/缩量幅度、量价是否配合）'
        + '③宽度与情绪（涨跌家数比、涨停跌停家数、炸板率、连板高度、北向资金）'
        + '④外盘映射（道指/纳指/标普/恒生，只标注对 A 股开盘的情绪传导，不等同基本面）'
        + '⑤政策与消息面（近 14 天政策类快讯，逐条标 利好/利空/中性）。'
        + '纪律：每个结论都带 evidence 数据依据；任何数据源取不到时该维度 quality 记为 partial/missing 并写明「数据存疑」，绝不编造数字；'
        + '只给条件判断与应对预案，不做点位预测。'
        + 'position 给出当前环境下的总仓位上限 cap_pct 与加仓/减仓触发条件（add_trigger / cut_trigger）。'
        + 'regime.basis 是定性的计算依据，regime.components 是趋势/宽度/量能/外盘四项的得分。',
      parameters: {},
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            as_of: { type: 'string' },
            headline: { type: 'string' },
            regime: { type: 'json' },
            indices: { type: 'json' },
            turnover: { type: 'json' },
            breadth: { type: 'json' },
            global: { type: 'json' },
            northbound: { type: 'json' },
            news: { type: 'json' },
            dimensions: { type: 'json' },
            position: { type: 'json' },
            data_quality: { type: 'string' },
            warnings: { type: 'json' },
            discipline: { type: 'string' },
            error: ERROR_PROP,
          },
        },
        render: renderJson,
      },
      timeoutMs: 45000,
      execute: async () => {
        try {
          return await marketSnapshot({})
        } catch (error) {
          return failure(ctx, error)
        }
      },
    })))

    disposers.push(ctx.tools.register(defineTool({
      name: 'stock_close',
      description:
        '按指定价格清仓一只持仓：从持仓里移除，写入历史（closed），并算好已实现盈亏与持有天数。'
        + 'realized_pnl = (close_price - 成本均价) × 数量，realized_pct 与 hold_days 同样由服务端算。'
        + '该代码没有持仓时返回明确错误，不会凭空写入一条离场记录。'
        + '和网页上的「清仓」按钮调用的是同一个 ledger.close() 方法。',
      parameters: {
        code: {
          type: 'string',
          description: '6 位股票代码，如 "600519"、"000001"（必须带前导零）。',
          required: true,
        },
        close_price: {
          type: 'number',
          description: '清仓价（每股，大于 0）。',
          required: true,
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            record: { type: 'json' },
            totals: { type: 'json' },
            history: { type: 'json' },
            ledger_path: LEDGER_PATH_PROP,
            error: ERROR_PROP,
          },
        },
        render: renderJson,
      },
      execute: async (args) => {
        try {
          const code = normalizeCode(args?.code)
          const closePrice = parsePrice(args?.close_price)
          const result = await ledger.close({ code, close_price: closePrice })
          return {
            ok: true,
            record: result.record,
            totals: result.totals,
            history: result.history,
            ledger_path: ledger.file,
          }
        } catch (error) {
          return failure(ctx, error)
        }
      },
    })))

    disposers.push(ctx.tools.register(defineTool({
      name: 'stock_remove',
      description:
        '从台账里彻底删除一只持仓：直接移除，不写历史（closed）、不计算已实现盈亏。'
        + '用于删掉录错的或不再跟踪的一行；与「清仓」不同——清仓会按卖价结算并写入历史。'
        + '该代码没有持仓时返回明确错误。和网页持仓表里的「删除」按钮调用同一个 ledger.remove() 方法。',
      parameters: {
        code: {
          type: 'string',
          description: '6 位股票代码，如 "600519"、"000001"（必须带前导零）。',
          required: true,
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            removed: { type: 'boolean' },
            code: { type: 'string' },
            totals: { type: 'json' },
            count: { type: 'integer' },
            ledger_path: LEDGER_PATH_PROP,
            error: ERROR_PROP,
          },
        },
        render: renderJson,
      },
      execute: async (args) => {
        try {
          const result = await ledger.remove({ code: args?.code })
          return {
            ok: true,
            removed: result.removed,
            code: result.code,
            totals: result.totals,
            count: result.count,
            ledger_path: ledger.file,
          }
        } catch (error) {
          return failure(ctx, error)
        }
      },
    })))

    ctx.logger?.info?.('dsh-stock-tracker: ledger at %s', ledger.file)
    return () => {
      for (const dispose of disposers.splice(0)) dispose?.()
    }
  }, 'dsh-stock-tracker: stock_open, stock_refresh, ledger_view, stock_close, stock_reduce, stock_edit, stock_remove, stock_scan, stock_calibrate, stock_review and market_view tools')

  // The settings page is a pure reader: one route, no writes, same numbers as
  // ledger_view. Registered on the authenticated Web channel so it inherits the
  // Host/Origin fence instead of inventing a second gate.
  ctx.inject(['connection'], (scoped) => {
    const connection = scoped.get('connection')
    const registry = connection?.fetch
    if (registry === undefined || typeof registry.register !== 'function') {
      ctx.logger?.warn?.('dsh-stock-tracker: Web settings page unavailable (no connection.fetch service)')
      return
    }
    const disposers = []
    disposers.push(registry.register({
      path: `${API_PREFIX}/ledger`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async () => {
        try {
          const snapshot = await ledger.view()
          const positions = snapshot.positions.map((position) => ({
            ...position,
            stop: stopPrice(position),
            stop_distance_pct: stopDistancePct(position),
          }))
          return jsonResponse({
            ok: true,
            value: {
              positions,
              totals: totalsWithWeight(snapshot.totals, positions),
              count: snapshot.count,
              ledger_path: ledger.file,
            },
          })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: {
              code: error?.code ?? 'internal',
              message: error?.message ?? String(error),
            },
          })
        }
      },
    }))


    // Per-position price plan for the positions table: 建仓价 / 加仓价 / 清仓价.
    // One quote + daily bars per code, at most four in flight, so a 20-stock
    // ledger does not burst the upstream endpoints. The plan itself is cached
    // for a few minutes inside lib/analyze.js.
    disposers.push(registry.register({
      path: `${API_PREFIX}/positions/levels`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const body = await readJsonBody(request)
          const requested = Array.isArray(body?.codes) ? body.codes : []
          const codes = []
          for (const raw of requested) {
            try {
              const code = normalizeCode(raw)
              if (!codes.includes(code)) codes.push(code)
            } catch {
              // A malformed code is skipped: the caller sends the ledger list.
            }
          }
          const snapshot = await ledger.view()
          const positions = new Map(snapshot.positions.map((position) => [position.code, position]))
          const settings = resolveSettings(config)
          const items = {}
          const queue = codes.slice(0, 40)
          const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
            while (queue.length > 0) {
              const code = queue.shift()
              try {
                items[code] = await positionPlan(code, {
                  cost: positions.get(code)?.price,
                  timeoutMs: settings.timeoutMs,
                })
              } catch (error) {
                items[code] = { code, error: error?.message ?? String(error) }
              }
            }
          })
          await Promise.all(workers)
          return jsonResponse({ ok: true, value: { items } })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: { code: error?.code ?? 'LEVELS_FAILED', message: error?.message ?? String(error) },
          })
        }
      },
    }))

    // Rank IC calibration: samples the live universe and rewrites factors.json.
    // The token, if any, stays on this machine — the response only carries weights.
    disposers.push(registry.register({
      path: `${API_PREFIX}/review`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const body = await readJsonBody(request)
          const horizon = normalizeHorizon(body?.horizon)
          const result = await reviewScanHistory({ horizon })
          return jsonResponse({ ok: true, value: { horizon, records: result.records, summary: result.summary } })
        } catch (error) {
          return jsonResponse({ ok: false, error: { code: 'REVIEW_FAILED', message: (error instanceof Error ? error.message : String(error)) } })
        }
      },
    }))

    // Market read for the 大盘 tab: same numbers the market_view tool returns.
    disposers.push(registry.register({
      path: `${API_PREFIX}/market`,
      methods: ['GET', 'POST'],
      fetch: async () => {
        try {
          return jsonResponse({ ok: true, value: await marketSnapshot({}) })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: {
              code: error?.code ?? 'MARKET_FAILED',
              message: error?.message ?? String(error),
            },
          })
        }
      },
    }))

    disposers.push(registry.register({
      path: `${API_PREFIX}/calibrate`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          if (!sameOrigin(request)) {
            return jsonResponse({ ok: false, error: { code: 'FORBIDDEN', message: '拒绝跨站写入台账' } }, 403)
          }
          const body = await readJsonBody(request)
          const result = await calibrateFromUniverse({
            settings: resolveSettings(config),
            sample: body?.sample,
            horizon: body?.horizon,
            windows: body?.windows,
          })
          const saved = await saveCalibration(result)
          return jsonResponse({ ok: true, value: { ...saved, factors_path: factorsPath() } })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: {
              code: error?.code ?? 'CALIBRATE_FAILED',
              message: error?.message ?? String(error),
            },
          })
        }
      },
    }))

    // Settings surface: GET reports the effective configuration with the
    // credential reduced to a boolean, POST rewrites the local settings file
    // only for same-origin callers. The token itself never enters a response.
    disposers.push(registry.register({
      path: `${API_PREFIX}/settings`,
      methods: ['GET', 'POST'],
      fetch: async (request) => {
        try {
          const method = String(request?.method ?? 'GET').toUpperCase()
          if (method !== 'POST') {
            return jsonResponse({ ok: true, value: publicSettings(resolveSettings(config)) })
          }
          if (!sameOrigin(request)) {
            return jsonResponse(
              { ok: false, error: { code: 'FORBIDDEN', message: '拒绝跨站写入设置' } },
              403,
            )
          }
          const saved = saveSettings(await readJsonBody(request))
          return jsonResponse({ ok: true, value: publicSettings(saved) })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: {
              code: error?.code ?? 'SETTINGS_INVALID',
              message: error?.message ?? String(error),
            },
          })
        }
      },
    }))
    // Candidate scan for the recommendation tab: same server-side scoring as
    // stock_scan, plus the holdings flag the page highlights rows with.
    disposers.push(registry.register({
      path: `${API_PREFIX}/scan`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const settings = resolveSettings(config)
          if (!isQuoteSourceConfigured(settings)) {
            return jsonResponse({
              ok: true,
              value: {
                unconfigured: true,
                message: '未配置行情源：请先在插件设置里填写 Tushare 凭证，或把数据源切回东方财富。',
                scanned_at: new Date().toISOString(),
                candidates: [],
                filtered: { chuangye: 0, kechuang: 0 },
              },
            })
          }
          const snapshot = await ledger.view()
          const body = await readJsonBody(request)
          const result = await scan({
            settings,
            holdings: snapshot.positions,
            excludeHeld: body?.exclude_held === true,
            cacheTtlMs: settings.cacheTtlMs,
          })
          return jsonResponse({
            ok: true,
            value: {
              unconfigured: false,
              scanned_at: result.scanned_at,
              provider: result.provider,
              candidates: result.candidates.map((candidate) => ({
                code: candidate.code,
                name: candidate.name,
                score: candidate.score_total,
                dims: candidate.scores,
                price: candidate.price,
                open: candidate.open,
                change_pct: candidate.change_pct,
                levels: candidate.levels,
                level_anchors: candidate.level_anchors,
                atr_pct: candidate.atr_pct,
                sizing: candidate.sizing,
                distance_note: candidate.distance_note,
                distance_code: candidate.distance_code,
                global_source: candidate.global_source,
                reasons: candidate.reasons,
                detail: candidate.detail,
                held: candidate.held,
                held_cost: candidate.held_cost,
                held_pnl_pct: candidate.held_pnl_pct,
                action: candidate.action,
                action_label: candidate.action_label,
                action_tone: candidate.action_tone,
                action_confidence: candidate.action_confidence,
                action_reason: candidate.action_reason,
                tier: candidate.tier,
                trigger: candidate.trigger,
                penalties: candidate.penalties,
                weighted_score: candidate.weighted_score,
                drag: candidate.drag,
              })),
              filtered: result.filtered,
              counts: result.counts,
              global: result.global,
              warnings: result.warnings,
              disclaimer: result.disclaimer,
            },
          })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: { code: error?.code ?? 'SCAN_FAILED', message: error?.message ?? String(error) },
          })
        }
      },
    }))

    // Live read on one held stock: the page's row click posts here and gets the
    // same five dimensions, price plan and verdict the rules produced.
    disposers.push(registry.register({
      path: `${API_PREFIX}/analyze`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          if (!sameOrigin(request)) {
            return jsonResponse({ ok: false, error: { code: 'FORBIDDEN', message: '拒绝跨站读取分析' } }, 403)
          }
          const body = await readJsonBody(request)
          const code = normalizeCode(body?.code)
          const snapshot = await ledger.view(code)
          const position = snapshot.positions[0] ?? null
          const settings = resolveSettings(config)
          const analysis = await analyzeStock({ code, position, settings })
          return jsonResponse({ ok: true, value: { ...analysis, ledger_path: ledger.file } })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: { code: error?.code ?? 'ANALYZE_FAILED', message: error?.message ?? String(error) },
          })
        }
      },
    }))

    // Stock lookup for the page's manual-add dialog. Without `code` it answers a
    // free-text query (code / name / pinyin initials) from Tencent's suggestion
    // endpoint; with `code` it returns that stock's latest quote so the dialog
    // can prefill the fill price. A failed quote is not an error: the page then
    // simply lets the user type the price.
    disposers.push(registry.register({
      path: `${API_PREFIX}/search`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const body = await readJsonBody(request)
          const rawCode = typeof body?.code === 'string' ? body.code.trim() : ''
          if (rawCode !== '') {
            const code = normalizeCode(rawCode)
            let name = null
            let price = null
            try {
              const quote = await fetchQuote(code)
              name = quote.name
              price = quote.price
            } catch {
              // Offline quote: keep the row, let the dialog ask for the price.
            }
            return jsonResponse({ ok: true, value: { items: [{ code, name, price }] } })
          }
          const items = await searchStocks(body?.query)
          return jsonResponse({ ok: true, value: { items } })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: { code: error?.code ?? 'SEARCH_FAILED', message: error?.message ?? String(error) },
          })
        }
      },
    }))

    // Open a position from the page: exactly the tool's ledger.open() method,
    // so a position added with the "+" button carries the same math as one
    // recorded by the model through stock_open.
    disposers.push(registry.register({
      path: `${API_PREFIX}/open`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          if (!sameOrigin(request)) {
            return jsonResponse({ ok: false, error: { code: 'FORBIDDEN', message: '拒绝跨站写入台账' } }, 403)
          }
          const body = await readJsonBody(request)
          const result = await ledger.open({
            code: body?.code,
            name: body?.name,
            price: body?.price,
            quantity: body?.quantity,
          })
          // The page's add lands on the same live marking as the stock_open tool.
          const position = (await syncNewPosition(ledger, result.position.code)) ?? result.position
          const snapshot = await ledger.view()
          return jsonResponse({
            ok: true,
            value: {
              ...result,
              position,
              count: snapshot.count,
              totals: snapshot.totals,
              ledger_path: ledger.file,
            },
          })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: { code: error?.code ?? 'OPEN_FAILED', message: error?.message ?? String(error) },
          })
        }
      },
    }))

    // Close a position from the page: exactly the tool's ledger.close() method.
    disposers.push(registry.register({
      path: `${API_PREFIX}/close`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          if (!sameOrigin(request)) {
            return jsonResponse({ ok: false, error: { code: 'FORBIDDEN', message: '拒绝跨站写入台账' } }, 403)
          }
          const body = await readJsonBody(request)
          const result = await ledger.close({
            code: normalizeCode(body?.code),
            close_price: parsePrice(body?.close_price),
          })
          return jsonResponse({
            ok: true,
            value: { ...result, ledger_path: ledger.file },
          })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: { code: error?.code ?? 'CLOSE_FAILED', message: error?.message ?? String(error) },
          })
        }
      },
    }))

    // Delete a position outright (no history, no realised P/L): the same
    // ledger.remove() method the stock_remove tool uses.
    disposers.push(registry.register({
      path: `${API_PREFIX}/remove`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          if (!sameOrigin(request)) {
            return jsonResponse({ ok: false, error: { code: 'FORBIDDEN', message: '拒绝跨站写入台账' } }, 403)
          }
          const body = await readJsonBody(request)
          const result = await ledger.remove({ code: body?.code })
          return jsonResponse({
            ok: true,
            value: { ...result, ledger_path: ledger.file },
          })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: { code: error?.code ?? 'REMOVE_FAILED', message: error?.message ?? String(error) },
          })
        }
      },
    }))

    // Sell part of a position (做T high leg): the tool's ledger.reduce() method.
    disposers.push(registry.register({
      path: `${API_PREFIX}/reduce`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          if (!sameOrigin(request)) {
            return jsonResponse({ ok: false, error: { code: 'FORBIDDEN', message: '拒绝跨站写入台账' } }, 403)
          }
          const body = await readJsonBody(request)
          const result = await ledger.reduce({
            code: body?.code,
            price: body?.price,
            quantity: body?.quantity,
          })
          return jsonResponse({ ok: true, value: { ...result, ledger_path: ledger.file } })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: { code: error?.code ?? 'REDUCE_FAILED', message: error?.message ?? String(error) },
          })
        }
      },
    }))

    // Fix a typo on cost/shares: the tool's ledger.edit() method.
    disposers.push(registry.register({
      path: `${API_PREFIX}/edit`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          if (!sameOrigin(request)) {
            return jsonResponse({ ok: false, error: { code: 'FORBIDDEN', message: '拒绝跨站写入台账' } }, 403)
          }
          const body = await readJsonBody(request)
          const result = await ledger.edit({
            code: body?.code,
            price: body?.price,
            quantity: body?.quantity,
          })
          return jsonResponse({ ok: true, value: { ...result, ledger_path: ledger.file } })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: { code: error?.code ?? 'EDIT_FAILED', message: error?.message ?? String(error) },
          })
        }
      },
    }))

        // Refresh every held price from the quote source: the same refreshPositions()
    // the stock_refresh tool uses, so the page cannot drift from the tool.
    disposers.push(registry.register({
      path: `${API_PREFIX}/refresh`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          if (!sameOrigin(request)) {
            return jsonResponse({ ok: false, error: { code: 'FORBIDDEN', message: '拒绝跨站写入台账' } }, 403)
          }
          const result = await refreshPositions(ledger)
          return jsonResponse({ ok: true, value: { ...result, ledger_path: ledger.file } })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: { code: error?.code ?? 'REFRESH_FAILED', message: error?.message ?? String(error) },
          })
        }
      },
    }))

    // Realized trades for the history tab.
    disposers.push(registry.register({
      path: `${API_PREFIX}/history`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const body = await readJsonBody(request)
          const result = await ledger.history({ month: body?.month })
          return jsonResponse({
            ok: true,
            value: { ...result, ledger_path: ledger.file },
          })
        } catch (error) {
          return jsonResponse({
            ok: false,
            error: { code: error?.code ?? 'HISTORY_FAILED', message: error?.message ?? String(error) },
          })
        }
      },
    }))
    return () => {
      for (const dispose of disposers) dispose?.()
    }
  })
}
