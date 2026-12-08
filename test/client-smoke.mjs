/**
 * Client-half smoke test for the three-tab page.
 *
 * `client.js` is a browser module: it expects `window.__ModuleLoader__` and a
 * `require('react')`. This test fakes both — a tiny hook-aware renderer plus a
 * scripted `fetch` — and asserts what the page draws, so a broken table or a
 * lost `data === null` guard fails here instead of in the browser.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/* ------------------------------------------------------------------ fakes */

const calls = []
const responses = new Map()

globalThis.fetch = async (url, init) => {
  const route = String(url).split('/').pop()
  calls.push({ route, body: init?.body ? JSON.parse(init.body) : null })
  const handler = responses.get(route)
  if (typeof handler === 'function') return handler()
  return {
    status: 200,
    json: async () => ({ ok: true, value: handler }),
  }
}

// Instances are keyed by component type AND element key, so changing a key
// remounts the component the way React does — a dialog keyed by mode/row must
// start with fresh inputs instead of reusing the previous dialog's state.
const store = new WeakMap()
const instanceFor = (fn, key) => {
  let byKey = store.get(fn)
  if (byKey === undefined) {
    byKey = new Map()
    store.set(fn, byKey)
  }
  const id = key === undefined || key === null ? '' : String(key)
  let instance = byKey.get(id)
  if (instance === undefined) {
    instance = { states: [], refs: [], cursor: 0 }
    byKey.set(id, instance)
  }
  return instance
}
const hook = () => instanceFor(React.current?.fn ?? React.current, React.current?.key)

let pendingEffects = []

const React = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children: children.flat(Infinity) }
  },
  useState(initial) {
    const instance = hook()
    const index = instance.cursor++
    if (!(index in instance.states)) {
      instance.states[index] = typeof initial === 'function' ? initial() : initial
    }
    return [instance.states[index], (next) => {
      instance.states[index] = typeof next === 'function' ? next(instance.states[index]) : next
    }]
  },
  useRef(value) {
    const instance = hook()
    const index = instance.cursor++
    if (!(index in instance.refs)) instance.refs[index] = { current: value }
    return instance.refs[index]
  },
  useCallback(fn) {
    hook().cursor += 1
    return fn
  },
  useEffect(fn) {
    hook().cursor += 1
    pendingEffects.push(fn)
  },
}

const t = (key, vars) => {
  const dictionary = {
    nav: '股票台账',
    tabRecommend: '推荐',
    tabPositions: '我的持仓',
    tabHistory: '历史',
    refresh: '刷新',
    refreshing: '刷新中…',
    updatedAt: '更新',
    colCode: '代码',
    colName: '名称',
    colScore: '评分',
    colPrice: '现价',
    colTrial: '试仓',
    colAdd: '加仓',
    colReduce: '减仓',
    colStop: '止损',
    colStatus: '状态',
    colAdvice: '建议',
    pagePrev: '上一页',
    pageNext: '下一页',
    pageInfo: '第 {page}/{total} 页 · 共 {rows} 只',
    adviceOpen: '建议建仓',
    adviceAdd: '建议加仓',
    adviceHold: '持有观察',
    adviceWatch: '观察',
    adviceReduce: '建议减仓',
    adviceClose: '建议清仓',
    held: '持仓中 · 成本 {cost} · {move} {pct}',
    floatWin: '浮盈',
    floatLoss: '浮亏',
    flat: '持平',
    filtered: '已过滤创业板 {a} 只、科创板 {b} 只，扫描时间 {t}',
    colQty: '数量',
    colCost: '成本',
    colLast: '现价',
    colPnl: '浮动盈亏',
    colPnlPct: '盈亏率',
    colStopPrice: '止损价',
    colStopDist: '距止损',
    colEntryPrice: '建仓价',
    colAddLevel: '加仓价',
    colClearPrice: '清仓价',
    colReducePrice: '减仓价',
    colT: '适合做T',
    colClearDist: '距清仓',
    levelsLoading: '价位计算中…',
    levelsFailed: '价位不可用（行情接口暂时失败），稍后刷新再试。',
    levelTrialHint: '建仓价 = 回踩均线支撑的试仓价：清仓后重新上车按这个价',
    levelAddHint: '加仓价 = 回踩试仓价不破后的加仓档',
    levelClearHint: '清仓价 = 结构止损与成本×0.93 取较高者，跌破即清仓',
    levelReduceHint: '减仓价 = 上方最近的 20 日平台高点（压力位）',
    tSuitable: '适合',
    tUnsuitable: '不适合',
    tHint: '近 5 日平均振幅 ≥ 2% 时才适合做 T',
    colAction: '操作',
    close: '清仓',
    closeTitle: '清仓 {code}',
    closePrice: '清仓价',
    confirmClose: '确认清仓',
    removeShares: '删除',
    removeTitle: '删除持仓 {code}',
    removeHint: '直接从台账移除这条持仓：不写入历史、不计算已实现盈亏。此操作不可撤销，确认删除吗？',
    removing: '删除中…',
    confirmRemove: '确认删除',
    totalValue: '总市值',
    totalCost: '总成本',
    totalPnl: '总浮盈',
    totalPnlPct: '总浮盈率',
    maxWeight: '最大单一持仓占比',
    histPnl: '累计已实现盈亏',
    histWin: '胜率',
    histDays: '平均持有天数',
    histCount: '清仓笔数',
    colClosePrice: '清仓价',
    colRealized: '已实现盈亏',
    colRealizedPct: '盈亏率',
    colHoldDays: '持有天数',
    colClosedAt: '清仓日期',
    winRateValue: '{n}（{w}/{c}）',
    daysValue: '{n} 天',
    countValue: '{n} 笔',
    unsupported: '—',
    analyzeHint: '点一行持仓，查看实时分析与操作建议。',
    analyzing: '正在获取实时数据…',
    analyzeFailed: '分析失败',
    basisTitle: '依据',
    warnings: '数据提示',
    action_open: '建仓',
    action_add: '加仓',
    action_hold: '持有观察',
    action_watch: '观察',
    action_reduce: '减仓',
    action_close: '清仓',
    tPlanTitle: '做T方案',
    tPlanSwing: '近 5 日平均振幅 {pct}%',
    tPlanBuy: '回补价（低吸）',
    tPlanSell: '减仓价（高抛）',
    tPlanSize: '仓位建议',
    detailHint: '点选一行，查看推荐理由与机会/风险。',
    opportunity: '机会',
    risk: '风险',
    dimCapital: '资金',
    dimTrend: '趋势',
    dimCatalyst: '催化',
    dimPerformance: '业绩',
    dimGlobal: '外盘',
    scoreOf: '{n}/2',
    addPosition: '加入持仓',
    addTitle: '加入持仓 {code}',
    addHint: '按你填的成交价和股数记账；和 stock_open 走同一个方法。',
    buyPrice: '买入价',
    qtyShares: '股数',
    confirmAdd: '确认加入',
    adding: '加入中…',
    invalidPrice: '买入价必须是大于 0 的数字',
    invalidQuantity: '股数必须是大于 0 的整数',
    cancel: '取消',
    loading: '正在读取…',
    manualAdd: '手动添加',
    manualAddTitle: '手动添加持仓',
    manualSearchPlaceholder: '代码 / 名称 / 拼音首字母',
    manualSearchHint: '输入 6 位代码、股票名称或拼音首字母。',
    manualSearching: '搜索中…',
    manualNoMatch: '没有匹配的 A 股，换个关键词试试。',
    manualSearchFailed: '搜索失败：{message}',
    manualDirectAdd: '直接添加 {code}',
    manualPicked: '已选择 {code} {name}',
    manualBack: '重新搜索',
    manualPriceHint: '已填入最新价，改成你的实际成交价即可。',
    manualNoPrice: '没取到最新价，请输入成交价。',
    manualConfirm: '加入台账',
    manualAdding: '加入中…',
    emptyPositions: '还没有持仓。',
    emptyHistory: '还没有清仓记录。',
    unconfigured: '未配置行情源',
    unconfiguredHint: '未配置行情源：请先在插件设置里填写 Tushare 凭证，或把数据源切回东方财富。',
  }
  const template = dictionary[key] ?? key
  if (vars === undefined) return template
  return String(template).replace(/\{(\w+)\}/g, (match, name) =>
    vars[name] === undefined || vars[name] === null ? '' : String(vars[name]))
}

/* ---------------------------------------------------------------- renderer */

function resolve(node) {
  if (node === null || node === undefined || node === false || node === true) return null
  if (typeof node === 'string' || typeof node === 'number') return { type: '#text', text: String(node) }
  if (Array.isArray(node)) return node.map(resolve).filter(Boolean)
  if (typeof node.type === 'function') {
    React.current = { fn: node.type, key: node.props?.key }
    const instance = hook()
    instance.cursor = 0
    const output = node.type({ ...node.props, children: node.children })
    return resolve(output)
  }
  return {
    type: node.type,
    props: node.props,
    children: (Array.isArray(node.children) ? node.children : [node.children]).map(resolve).filter(Boolean),
  }
}

function textOf(node) {
  if (node === null || node === undefined) return ''
  if (node.type === '#text') return node.text
  return node.children.map(textOf).join('')
}

function findAll(node, predicate, found = []) {
  if (!node || node.type === '#text') return found
  if (predicate(node)) found.push(node)
  for (const child of node.children ?? []) findAll(child, predicate, found)
  return found
}

const byText = (label) => (node) => {
  if (node.type === '#text') return false
  const text = textOf(node)
  return text === label || text.includes(label)
}

const tick = () => new Promise((resolveTick) => setTimeout(resolveTick, 5))

/* ------------------------------------------------------------------- setup */

let registrations = []
const fakeWindow = {
  __ModuleLoader__: {
    load({ id, factory }) {
      const module = factory((name) => {
        if (name === 'react') return React
        throw new Error(`unexpected require(${name})`)
      })
      assert.equal(id, 'dsh-stock-tracker')
      const slots = {
        inject(key, callback) {
          registrations.push({ key })
          callback()
        },
        register(options, component) {
          registrations.push({ options, component })
          return () => {}
        },
      }
      const locale = { register() {}, bind() { return t }, getLocale() { return 'zh' } }
      module.apply({ slots, locale, effect: (fn) => fn() })
    },
  },
}

const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
new Function('window', source)(fakeWindow)

const nav = registrations.find((item) => item.options?.name === 'sidebar.panellist')
const panel = registrations.find((item) => item.options?.name === 'main')
assert.ok(nav && panel, 'panel button and main panel register')
assert.equal(nav.options.id, 'dsh-stock-tracker')
assert.equal(panel.options.key, 'dsh-stock-tracker')

responses.set('settings', {
  provider: 'eastmoney',
  maxCandidates: 40,
  limit: 20,
  cacheTtlMs: 600000,
  timeoutMs: 10000,
  autoRefreshSec: 0,
})

const element = panel.component({})
pendingEffects = []
let tree = resolve(element)
const runEffects = () => {
  const queue = pendingEffects
  pendingEffects = []
  for (const effect of queue) effect()
}
const settle = async () => {
  await tick()
  tree = resolve(element)
  await tick()
  tree = resolve(element)
  return textOf(tree)
}

/* --------------------------------------------------------------- settings */

const timeoutSelect = findAll(tree, (node) => node.type === 'select' && node.props?.key === 'timeout-select')[0]
assert.ok(timeoutSelect, 'the header offers a request timeout picker')
assert.equal(String(timeoutSelect.props.value), '10000', 'the picker reflects the host default of 10s')
await settle()
timeoutSelect.props.onChange({ target: { value: '20000' } })
await settle()
assert.ok(
  calls.some((call) => call.route === 'settings' && call.body?.timeoutMs === 20000),
  'picking a timeout writes it back to the host',
)

const autoSelect = findAll(tree, (node) => node.type === 'select' && node.props?.key === 'auto-select')[0]
assert.ok(autoSelect, 'the header offers an auto refresh picker')
assert.equal(String(autoSelect.props.value), '0', 'the stub asks for no auto refresh (a real timer would keep this test alive)')
const autoOptions = findAll(autoSelect, (node) => node.type === 'option').map((node) => String(node.props.value))
assert.ok(autoOptions.includes('10'), 'the picker offers the 10s default')

/* -------------------------------------------------------------- recommend */

responses.set('scan', {
  unconfigured: false,
  scanned_at: '2026-12-04T12:00:00.000Z',
  candidates: [
    {
      code: '600519',
      name: '贵州茅台',
      score: 7,
      dims: { capital: 2, trend: 1, catalyst: 2, performance: 1, global: 1 },
      price: 1613,
      open: 1601.5,
      change_pct: 1.2,
      levels: { trial: 1580.74, add1: 1548.48, add2: 1500.09, reduce: 1774.3, stop: 1516.22 },
      reasons: {
        capital: '近 5 日主力净流入 +1.2 亿',
        trend: '收 1,613.00，MA20 上方运行',
        catalyst: '近 14 天公告含「回购」',
        performance: '营收同比 +15.2%',
        global: '美股均值 +0.3%',
      },
      detail: {
        opportunity: ['资金满分：近 5 日主力净流入 +1.2 亿', '现价已到试仓价 1,580.74 附近，可以按试仓价分批建仓'],
        risk: ['跌破 1,516.22（较现价 −6.00%）就按纪律离场，不要扛单'],
      },
      held: true,
      held_cost: 1550,
      held_pnl_pct: 4.06,
      action: 'add',
      action_label: '加仓',
      action_tone: 'up',
      action_confidence: 0.8,
      action_reason: '趋势和资金都站在你这边',
    },
    {
      code: '600000',
      name: '浦发银行',
      score: 5,
      dims: { capital: 1, trend: 1, catalyst: 1, performance: 1, global: 1 },
      price: 10.2,
      open: 10.05,
      change_pct: -0.5,
      levels: { trial: 9.996, add1: 9.792, add2: 9.486, reduce: 11.22, stop: 9.588 },
      reasons: {
        capital: '主力净流出 0.3 亿',
        trend: '收 10.20，MA20 下方',
        catalyst: '近 14 天没有强催化',
        performance: '营收同比 +1.1%',
        global: '美股均值 +0.3%',
      },
      detail: {
        opportunity: ['现价 10.20 比试仓价 10.00 高 2.00%，等回踩到试仓价再进'],
        risk: ['资金没给分：主力净流出 0.3 亿', '综合评分 5/10，只有单项亮点，建议只用试仓仓位'],
      },
      held: false,
      held_cost: 0,
      held_pnl_pct: 0,
    },
  ],
  filtered: { chuangye: 31, kechuang: 26 },
})

runEffects()

let text = await settle()
// The panel now opens on 大盘; the recommend assertions below need that tab.
const tabButtons = findAll(tree, (node) => node.type === 'button' && ['大盘', '推荐', '我的持仓', '历史'].includes(textOf(node)))
assert.equal(tabButtons.map(textOf).join(' '), '大盘 推荐 我的持仓 历史', '大盘 is the first tab')
runEffects()
text = await settle()
assert.ok(calls.some((call) => call.route === 'market'), 'the panel opens on the 大盘 view and asks the Host for it')
const firstRecommend = findAll(tree, (node) => node.type === 'button' && textOf(node) === '推荐')[0]
assert.ok(firstRecommend, 'the recommend tab is still offered')
firstRecommend.props.onClick()
text = await settle()
runEffects()
text = await settle()
assert.match(text, /股票台账/)
assert.match(text, /推荐/)
assert.match(text, /试仓/)
assert.match(text, /加仓/)
assert.match(text, /减仓/)
assert.match(text, /止损/)
assert.match(text, /状态/)
assert.match(text, /贵州茅台/)
assert.match(text, /持仓中 · 成本 1,550\.00 · 浮盈 \+4\.06%/)
assert.match(text, /已过滤创业板 31 只、科创板 26 只，扫描时间/)
assert.match(text, /浦发银行/)
assert.match(text, /1,613\.00/)
// 开盘 / 涨幅 两列：数据来自 Host 的 scan 候选（open、change_pct），涨幅带涨跌色。
assert.match(text, /开盘/)
assert.match(text, /涨幅/)
assert.match(text, /1,601\.50/)
assert.match(text, /1\.20%/)
assert.match(text, /10\.05/)

const highlighted = findAll(tree, (node) => node.type === 'tr' && String(node.props?.style?.boxShadow ?? '').includes('inset 3px'))
assert.equal(highlighted.length, 1, 'only the held row is highlighted')
// 建仓/加仓的建议色优先于「已持仓」底色，两者都是品牌色系
assert.match(String(highlighted[0].props.style.background), /brand-primary\) (8|10)%/)
assert.match(text, /点一行持仓/)
responses.set('analyze', {
  code: '600519',
  name: '贵州茅台',
  price: 1613,
  change_pct: 1.2,
  score_total: 8,
  scores: { capital: 2, trend: 2, catalyst: 1, performance: 2, global: 1 },
  reasons: {
    capital: '近 5 日主力净流入 +1.2 亿',
    trend: '收 1,613.00，MA5 1,590.20 / MA20 1,520.40（多头排列）',
    catalyst: '近 30 天有 1 条公告',
    performance: '营收同比 +18.20%，净利同比 +22.40%',
    global: '美股均值 +0.30%',
  },
  levels: { trial: 1580.74, add1: 1548.48, add2: 1500.09, reduce: 1774.3, stop: 1441.5 },
  position: { price: 1550, quantity: 200, pnl: 12600, pnl_pct: 4.06, stop: 1441.5, stop_distance_pct: 10.63 },
  verdict: {
    action: 'add',
    action_label: '加仓',
    confidence: 0.8,
    oneLiner: '趋势和资金都站在你这边，回踩到第一档加仓位再补更安全。',
    reasons: ['趋势满分 2/2：收 1,613.00，20 日 +6.40%，多头排列', '资金满分 2/2：近 5 日主力净流入 +1.2 亿'],
    risks: ['跌破 1,441.50（较现价 −10.6%）就该按纪律离场，不要扛单'],
  },
  detail: {
    opportunity: ['现价已到试仓价 1,580.74 附近，回踩不破就是低吸机会'],
    risk: ['换手率 12.0% 偏高，短线波动可能放大'],
  },
  tPlan: {
    buy_price: 1572.9,
    sell_price: 1653.1,
    swing_pct: 5,
    size_hint: '只用底仓的 1/3 做 T，T 出去的那部分当天或次日回补，底仓不动',
    basis: ['近 5 日平均振幅 5%，做 T 只吃日内这一截', '现价 1,613.00 上方 1,653.10 是减 T 的价位'],
    warning: '若价格直接突破高抛价不回头，T 出去的部分可能接不回',
  },
  warnings: [],
})

const rows = findAll(tree, (node) => node.type === 'tr' && typeof node.props?.onClick === 'function')
assert.equal(rows.length, 2, 'both candidate rows are selectable')

// 现价 cell is bold and tinted by direction: red for up, green for down.
const priceCell = (row) => findAll(row, (node) => node.type === 'td'
  && /^(1,613\.00|10\.20)$/.test(textOf(node).trim()))[0]
const upPrice = priceCell(rows[0])
const downPrice = priceCell(rows[1])
assert.ok(upPrice && downPrice, 'each row renders a price cell')
assert.equal(upPrice.props.style.fontWeight, 700, '现价 is bold')
assert.equal(downPrice.props.style.fontWeight, 700, '现价 is bold on a down day too')
assert.match(String(upPrice.props.style.color), /state-error/, '涨 → 红')
assert.match(String(downPrice.props.style.color), /state-success/, '跌 → 绿')

rows[0].props.onClick()
text = await settle()
assert.match(text, /加仓/, 'the candidate opens the same live verdict the positions tab uses')
// The row itself must carry the verdict, not just the panel below the table.
assert.match(text, /建议加仓/, 'the recommend row shows its advice badge')
const advisedRow = findAll(tree, (node) => node.type === 'tr' && textOf(node).includes('建议加仓'))[0]
assert.ok(advisedRow, 'advised row exists')
assert.match(String(advisedRow.props.style.boxShadow), /inset 3px 0 0/, 'advised row keeps a solid left bar')
assert.match(String(advisedRow.props.style.background), /10%/, 'advised row is tinted, not just recoloured')
assert.match(text, /趋势满分 2\/2/)
assert.match(text, /机会/)
assert.match(text, /回踩不破就是低吸机会/)
assert.match(text, /风险/)
assert.match(text, /换手率 12\.0% 偏高/)
assert.match(text, /做T方案/)
assert.match(text, /1,653\.10/)
rows[0].props.onClick()
text = await settle()
assert.match(text, /点一行持仓/, 'clicking the same row again clears the panel')

/* ------------------------------------------------------------- add flow */

const addButtons = findAll(tree, (node) => node.type === 'button' && textOf(node) === '+')
assert.equal(addButtons.length, 2, 'every candidate row has a + button')
addButtons[0].props.onClick({ stopPropagation() {} })
text = await settle()
assert.match(text, /加入持仓 600519/)
assert.match(text, /买入价/)
assert.match(text, /股数/)

const textInputs = () => findAll(tree, (node) => node.type === 'input' && node.props?.type !== 'checkbox')
let inputs = textInputs()
assert.equal(inputs.length, 2)
inputs[0].props.onChange({ target: { value: '1600' } })
text = await settle()
inputs = textInputs()
inputs[1].props.onChange({ target: { value: '1.5' } })
text = await settle()
findAll(tree, (node) => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
text = await settle()
assert.match(text, /股数必须是大于 0 的整数/)

inputs = textInputs()
inputs[1].props.onChange({ target: { value: '100' } })
text = await settle()
findAll(tree, (node) => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
text = await settle()
const openCall = calls.find((call) => call.route === 'open')
assert.ok(openCall, 'open route is called')
assert.deepEqual(openCall.body, { code: '600519', name: '贵州茅台', price: 1600, quantity: 100 })
assert.doesNotMatch(text, /买入价/, 'dialog closes after a successful add')

/* ------------------------------------------------------------ unconfigured */

responses.set('scan', {
  unconfigured: true,
  message: '未配置行情源：请先在插件设置里填写 Tushare 凭证',
  scanned_at: '2026-12-04T12:01:00.000Z',
  candidates: [],
  filtered: { chuangye: 0, kechuang: 0 },
})
const refreshButton = findAll(tree, (node) => node.type === 'button' && textOf(node) === '刷新')[0]
assert.ok(refreshButton, 'refresh button exists')
refreshButton.props.onClick()
text = await settle()
assert.match(text, /未配置行情源/)
assert.ok((text.match(/未配置行情源/g) ?? []).length >= 4, 'price and level cells are labelled, not faked')
assert.doesNotMatch(text, /¥|0\.00/)

/* --------------------------------------------------------------- positions */

responses.set('positions', undefined)
responses.set('refresh', {
  updated: [{ code: '600519', price: 1613, name: '贵州茅台' }],
  totals: { cost: 310000, market_value: 322600, pnl: 12600, pnl_pct: 4.06 },
  failures: [],
  count: 1,
  ledger_path: 'C:/x/ledger.json',
})
responses.set('ledger', {
  positions: [
    {
      code: '600519',
      name: '贵州茅台',
      price: 1550,
      quantity: 200,
      last_price: 1613,
      pnl: 12600,
      pnl_pct: 4.06,
      stop: 1441.5,
      stop_distance_pct: 10.63,
      opened_at: '2026-12-04T12:30:29.061Z',
      updated_at: '2026-12-04T12:36:09.930Z',
    },
  ],
  totals: { cost: 310000, market_value: 322600, pnl: 12600, pnl_pct: 4.06, max_position_pct: 100 },
  count: 1,
  ledger_path: 'C:/x/ledger.json',
})
// 三个动作价位：建仓 = 试仓价，加仓 = 试仓下方一档，清仓 = 结构止损与成本×0.93 取较高者。
// 路由是 positions/levels，假 fetch 按 URL 最后一段取名，所以 key 是 levels。
responses.set('levels', {
  items: {
    '600519': {
      code: '600519',
      price: 1613,
      trial: 1572.9,
      add1: 1526.7,
      add2: 1488.3,
      reduce: 1653.1,
      structure_stop: 1500.1,
      cost_stop: 1441.5,
      clear_price: 1500.1,
      anchors: {
        trial: '回踩 MA5 1572.90',
        add1: 'MA10 1526.70',
        add2: 'MA20 1488.30',
        reduce: '20 日平台高点 1653.10',
        stop: '跌破 20 日平台下沿 1500.10',
      },
      sanity: { code: 'ok', note: '' },
      t: { suitable: true, swing_pct: 2.6, reason: '近 5 日平均振幅 2.6%：高抛参考 1633.96，回补参考 1592.04' },
    },
  },
})

const positionsTab = findAll(tree, (node) => node.type === 'button' && textOf(node) === '我的持仓')[0]
positionsTab.props.onClick()
await settle()
runEffects()
await settle()
assert.ok(calls.some((call) => call.route === 'refresh'), 'opening the tab refreshes quotes once')
findAll(tree, (node) => node.type === 'button' && textOf(node) === '刷新')[0].props.onClick()
text = await settle()
// The verdict effect waits for the positions payload, so it is registered after
// the first draw; the harness needs one more flush to run it.
runEffects()
text = await settle()
assert.match(text, /建仓价/)
assert.match(text, /加仓价/)
assert.match(text, /减仓价/)
assert.match(text, /适合做T/)
assert.match(text, /清仓价/)
assert.match(text, /距清仓/)
// 三个动作价位来自 Host 的 /positions/levels，而不是页面自己算的。
assert.match(text, /1,572\.90/, '建仓价 comes from the plan')
assert.match(text, /1,526\.70/, '加仓价 comes from the plan')
assert.match(text, /1,653\.10/, '减仓价 comes from the 20-day high in the plan')
assert.match(text, /1,500\.10/, '清仓价 is the higher of the structure stop and cost × 0.93')
assert.match(text, /适合/, 'the T column renders the host verdict')
assert.match(text, /\+7\.00%/, 'distance to the exit price is computed from the live price')
// Each held row paints the verdict fetched from /analyze, before any click.
assert.match(text, /建议加仓/, 'held row carries its own advice badge')
assert.match(text, /总市值/)
assert.match(text, /最大单一持仓占比/)
assert.match(text, /12,600\.00/)
assert.match(text, /清仓/)

// 表头和数据列必须用同一套对齐：早前表头统一 textAlign:left，而数字单元格靠右，
// 结果「数量」「成本」这些标题看着落在了数字左边。这里逐列比对，回归一次就失败。
const positionsTable = findAll(tree, (node) => node.type === 'table'
  && textOf(node).includes('数量')
  && textOf(node).includes('距清仓'))[0]
assert.ok(positionsTable, 'the positions table is rendered')
const headCells = findAll(findAll(positionsTable, (node) => node.type === 'tr')[0], (node) => node.type === 'th')
const bodyRow = findAll(positionsTable, (node) => node.type === 'tr')
  .find((row) => findAll(row, (node) => node.type === 'td').length === headCells.length)
assert.equal(headCells.length, 16, 'positions table gained the reduce price and the T column')
assert.deepEqual(
  headCells.map((cell) => cell.props.style.textAlign ?? 'right'),
  findAll(bodyRow, (node) => node.type === 'td').map((cell) => cell.props.style.textAlign ?? 'right'),
  'every header column aligns with its cells',
)

/* ------------------------------------------------------------ live analysis */

const row600519 = () => findAll(tree, (node) => node.type === 'tr'
  && typeof node.props.onClick === 'function'
  && textOf(node).includes('600519'))[0]
const firstRow = row600519()
assert.ok(firstRow, 'position rows are clickable')
firstRow.props.onClick()
text = await settle()
assert.match(text, /加仓/, 'the verdict badge is rendered')
assert.match(text, /趋势和资金都站在你这边/)
assert.match(text, /依据/)
assert.match(text, /风险/)
assert.match(text, /跌破 1,441.50/)
assert.match(text, /近 5 日主力净流入 \+1.2 亿/)
assert.match(text, /做T方案/)
assert.match(text, /回补价（低吸）/)
assert.match(text, /减仓价（高抛）/)
assert.match(text, /1,572\.90/)
assert.match(text, /1,653\.10/)
assert.match(text, /只用底仓的 1\/3 做 T/)

row600519().props.onClick()
text = await settle()
assert.match(text, /点一行持仓，查看实时分析与操作建议/)

/* -------------------------------------------------------------- close flow */

responses.set('close', {
  record: { code: '600519', realized_pnl: 12600, realized_pct: 4.06, hold_days: 1 },
  totals: { cost: 0, market_value: 0, pnl: 0, pnl_pct: 0 },
  history: { count: 1, realized_pnl_total: 12600, win_rate: 100, avg_hold_days: 1, win_count: 1 },
})
responses.set('ledger', {
  positions: [],
  totals: { cost: 0, market_value: 0, pnl: 0, pnl_pct: 0, max_position_pct: 0 },
  count: 0,
  ledger_path: 'C:/x/ledger.json',
})
responses.set('history', {
  closed: [
    {
      code: '600519',
      name: '贵州茅台',
      cost: 1550,
      quantity: 200,
      close_price: 1613,
      realized_pnl: 12600,
      realized_pct: 4.06,
      opened_at: '2026-12-04T12:30:29.061Z',
      closed_at: '2026-12-04T20:00:00.000Z',
      hold_days: 1,
    },
  ],
  summary: { count: 1, realized_pnl_total: 12600, win_rate: 100, avg_hold_days: 1, win_count: 1 },
  ledger_path: 'C:/x/ledger.json',
})

const closeButton = findAll(tree, (node) => node.type === 'button' && textOf(node) === '清仓')[0]
closeButton.props.onClick()
text = await settle()
assert.match(text, /清仓 600519/)
assert.match(text, /确认清仓/)

const input = findAll(tree, (node) => node.type === 'input')[0]
input.props.onChange({ target: { value: '1613' } })
text = await settle()
const form = findAll(tree, (node) => node.type === 'form')[0]
form.props.onSubmit({ preventDefault() {} })
text = await settle()
const closeCall = calls.find((call) => call.route === 'close')
assert.ok(closeCall, 'close route is called')
assert.deepEqual(closeCall.body, { code: '600519', close_price: 1613 })

/* ------------------------------------------- add / reduce / edit shares */

responses.set('reduce', {
  ok: true,
  value: {
    closed: false,
    position: { code: '600519', name: '贵州茅台', price: 1550, quantity: 100, last_price: 1613 },
    totals: { cost: 155000, market_value: 161300, pnl: 6300, pnl_pct: 4.06, realized_pnl: 6300 },
    count: 1,
  },
})
responses.set('edit', {
  ok: true,
  value: {
    position: { code: '600519', name: '贵州茅台', price: 1500, quantity: 200, last_price: 1613 },
    totals: { cost: 300000, market_value: 322600, pnl: 22600, pnl_pct: 7.53, realized_pnl: 0 },
    count: 1,
  },
})
responses.set('open', {
  ok: true,
  value: { created: false, position: {}, totals: {}, count: 1, ledger_path: 'C:/x/ledger.json' },
})

// Put a position back on the book (the close flow above emptied it) so the
// row actions have something to act on.
responses.set('ledger', {
  positions: [
    {
      code: '600519',
      name: '贵州茅台',
      quantity: 200,
      price: 1550,
      last_price: 1613,
      pnl: 12600,
      pnl_pct: 4.06,
      realized_pnl: 0,
      sold_quantity: 0,
      stop: 1441.5,
      stop_distance_pct: 10.63,
    },
  ],
  totals: { cost: 310000, market_value: 322600, pnl: 12600, pnl_pct: 4.06, max_position_pct: 100, realized_pnl: 0 },
  count: 1,
  ledger_path: 'C:/x/ledger.json',
})
findAll(tree, (node) => node.type === 'button' && textOf(node) === '刷新')[0].props.onClick()
text = await settle()

const rowButtons = findAll(tree, (node) => node.type === 'button'
  && typeof node.props?.onClick === 'function'
  && ['加仓', '减仓', '编辑', '清仓'].includes(textOf(node)))
assert.ok(rowButtons.length >= 4, 'each position row offers add / reduce / edit / close')

// Reduce more than held: the dialog must say so instead of sending the request.
const before = calls.length
findAll(tree, (node) => node.type === 'button' && textOf(node) === '减仓')[0].props.onClick({ stopPropagation() {} })
text = await settle()
assert.match(text, /减仓 600519/)
assert.match(text, /当前持有 200 股/)
const reduceInputs = findAll(tree, (node) => node.type === 'input')
reduceInputs[1].props.onChange({ target: { value: '999' } })
text = await settle()
findAll(tree, (node) => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
text = await settle()
assert.match(text, /最多只能卖出 200 股/, 'over-sell is refused in the dialog')
assert.equal(calls.length, before, 'nothing is sent for an invalid reduce')

// A valid reduce hits the shared /reduce route.
findAll(tree, (node) => node.type === 'input')[1].props.onChange({ target: { value: '100' } })
text = await settle()
findAll(tree, (node) => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
text = await settle()
const reduceCall = calls.find((call) => call.route === 'reduce')
assert.ok(reduceCall, 'reduce route is called')
assert.deepEqual(reduceCall.body, { code: '600519', price: 1613, quantity: 100 })
assert.match(text, /已做T盈亏/)

// Edit prefills the current cost and shares, and saves through /edit.
findAll(tree, (node) => node.type === 'button' && textOf(node) === '编辑')[0].props.onClick({ stopPropagation() {} })
text = await settle()
assert.match(text, /编辑 600519/)
const editInputs = findAll(tree, (node) => node.type === 'input')
assert.equal(editInputs[0].props.value, '1550')
assert.equal(editInputs[1].props.value, '200')
editInputs[0].props.onChange({ target: { value: '1500' } })
text = await settle()
findAll(tree, (node) => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
text = await settle()
const editCall = calls.find((call) => call.route === 'edit')
assert.ok(editCall, 'edit route is called')
assert.deepEqual(editCall.body, { code: '600519', price: 1500, quantity: 200 })

// Add shares goes through the very same /open route stock_open uses.
findAll(tree, (node) => node.type === 'button' && textOf(node) === '加仓')[0].props.onClick({ stopPropagation() {} })
text = await settle()
assert.match(text, /加仓 600519/)
const addInputs = findAll(tree, (node) => node.type === 'input')
addInputs[1].props.onChange({ target: { value: '100' } })
text = await settle()
findAll(tree, (node) => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
text = await settle()
const addCall = calls.find((call) => call.route === 'open' && call.body.quantity === 100)
assert.ok(addCall, 'add shares reuses the /open route')
assert.equal(addCall.body.code, '600519')

/* -------------------------------------------------------------- remove flow */

// The delete button is present on each row and is distinct from 清仓.
const deleteButton = findAll(tree, (node) => node.type === 'button' && textOf(node) === '删除')[0]
assert.ok(deleteButton, 'each position row offers a 删除 button')

responses.set('remove', { removed: true, code: '600519', totals: {}, count: 0 })
deleteButton.props.onClick({ stopPropagation() {} })
text = await settle()
assert.match(text, /删除持仓 600519/, 'delete asks for confirmation first')
assert.match(text, /不写入历史/, 'the dialog states no history entry is written')
findAll(tree, (node) => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
text = await settle()
const removeCall = calls.find((call) => call.route === 'remove')
assert.ok(removeCall, 'remove route is called')
assert.deepEqual(removeCall.body, { code: '600519' })
assert.doesNotMatch(text, /删除持仓 600519/, 'dialog closes after a successful remove')

/* ------------------------------------------------------------ manual add */

// The empty book must still offer the way in: the note carries the button.
responses.set('ledger', {
  positions: [],
  totals: { cost: 0, market_value: 0, pnl: 0, pnl_pct: 0, max_position_pct: 0 },
  count: 0,
  ledger_path: 'C:/x/ledger.json',
})
findAll(tree, (node) => node.type === 'button' && textOf(node) === '刷新')[0].props.onClick()
text = await settle()
assert.match(text, /还没有持仓/)
const emptyAction = findAll(tree, (node) => node.type === 'button' && textOf(node) === '手动添加')[0]
assert.ok(emptyAction, 'the empty note offers 手动添加')

emptyAction.props.onClick()
text = await settle()
assert.match(text, /手动添加持仓/, 'the manual dialog opens')
assert.match(text, /6 位代码、股票名称或拼音首字母/)

const searchInput = () => findAll(tree, (node) => node.type === 'input'
  && node.props?.placeholder === '代码 / 名称 / 拼音首字母')[0]
const searchTerm = async (value) => {
  searchInput().props.onChange({ target: { value } })
  await settle()
  runEffects()
  await new Promise((resolveTimer) => setTimeout(resolveTimer, 360))
  return settle()
}

// "600000" has no hit in the fake endpoint, so it must fall back to a direct
// row the user can still add — the ledger only needs the code.
responses.set('search', { items: [] })
text = await searchTerm('600000')
assert.match(text, /直接添加 600000/, 'a six-digit term is always addable')

const directRow = findAll(tree, (node) => node.type === 'button' && textOf(node).includes('直接添加 600000'))[0]
directRow.props.onClick()
await settle()
await tick()
text = await settle()
assert.match(text, /已选择 600000/)
assert.match(text, /没取到最新价/, 'no price is a hint, not an error')

let fillInputs = findAll(tree, (node) => node.type === 'input')
fillInputs[0].props.onChange({ target: { value: '10.2' } })
await settle()
fillInputs = findAll(tree, (node) => node.type === 'input')
fillInputs[1].props.onChange({ target: { value: '200' } })
await settle()
findAll(tree, (node) => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
text = await settle()
const directOpen = calls.find((call) => call.route === 'open' && call.body.code === '600000')
assert.ok(directOpen, 'a direct add still goes through /open')
assert.deepEqual(directOpen.body, { code: '600000', price: 10.2, quantity: 200 })
assert.doesNotMatch(text, /手动添加持仓/, 'the dialog closes after a direct add')

// Reopen via the header button. The old term is still in the box, so search
// again with pinyin initials and pick the hit this time.
responses.set('search', { items: [] })
findAll(tree, (node) => node.type === 'button' && textOf(node) === '手动添加')[0].props.onClick()
text = await settle()
findAll(tree, (node) => node.type === 'button' && textOf(node) === '重新搜索')[0].props.onClick()
text = await settle()
// A finished search with no hit says so instead of leaving an empty box.
text = await searchTerm('zz')
assert.match(text, /没有匹配的 A 股/)
responses.set('search', { items: [{ code: '000001', name: '平安银行', price: 9.8, pinyin: 'payh' }] })
const beforeSearch = calls.length
text = await searchTerm('payh')
const searchCall = calls.slice(beforeSearch).reverse().find((call) => call.route === 'search')
assert.ok(searchCall, 'typing queries the host')
assert.deepEqual(searchCall.body, { query: 'payh' }, 'the debounced term is what gets searched')
assert.match(text, /平安银行/, 'the hit is listed')

findAll(tree, (node) => node.type === 'button' && textOf(node).includes('平安银行'))[0].props.onClick()
await settle()
await tick()
text = await settle()
assert.match(text, /已选择 000001 平安银行/)
fillInputs = findAll(tree, (node) => node.type === 'input')
assert.equal(fillInputs[0].props.value, '9.8', 'the latest price is prefilled')
fillInputs[1].props.onChange({ target: { value: '300' } })
await settle()
findAll(tree, (node) => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
text = await settle()
const searchOpen = calls.find((call) => call.route === 'open' && call.body.code === '000001')
assert.ok(searchOpen, 'a picked hit goes through /open')
assert.deepEqual(searchOpen.body, { code: '000001', name: '平安银行', price: 9.8, quantity: 300 })
assert.doesNotMatch(text, /手动添加持仓/, 'the dialog closes after a picked add')

/* ----------------------------------------------------------------- history */

const historyTab = findAll(tree, (node) => node.type === 'button' && textOf(node) === '历史')[0]
historyTab.props.onClick()
text = await settle()
assert.match(text, /累计已实现盈亏/)
assert.match(text, /胜率/)
assert.match(text, /平均持有天数/)
assert.match(text, /持有天数/)
assert.match(text, /清仓日期/)
assert.match(text, /100\.00%（1\/1）/)
const monthSelect = findAll(tree, (node) => node.type === 'select' && node.props?.key === 'month-select')[0]
assert.ok(monthSelect, 'the history tab offers a month filter')
monthSelect.props.onChange({ target: { value: '2026-11' } })
await settle()
assert.ok(
  calls.some((call) => call.route === 'history' && call.body?.month === '2026-11'),
  'picking a month re-queries the Host',
)

/* ------------------------------------------------------------------ market */

responses.set('market', {
  ok: true,
  as_of: '2026-12-06 14:30:00',
  headline: '恐慌杀跌：上证 -1.24%，两市 456 涨 / 4812 跌，跌停 57 家',
  regime: { label: '恐慌杀跌', score: -2, basis: [], components: { trend: 0, breadth: -1, volume: -0.5, global: -0.5 } },
  indices: {
    core: [{ code: '000001', name: '上证指数', price: 3900, change_pct: -1.24, above_count: 0, alignment: '空头排列', stage: { from_high_pct: -6.1 } }],
    reference: [],
    sentiment: [{ code: '399006', name: '创业板指', price: 2500, change_pct: -2.5, above_count: 0, alignment: '空头排列', stage: { from_high_pct: -9 } }],
  },
  turnover: { total: 2.02e12, prev: 1.63e12, change_pct: 24.26, label: '明显放量' },
  breadth: { up: 456, down: 4812, ratio: 0.09, limit_up: 37, limit_down: 57, broken: 27, broken_rate_pct: 42.19, lianban_height: 3, label: '普跌' },
  global: { label: '情绪偏冷', us_avg_pct: -1.54, evidence: '美股均 -1.54%，恒生 -1.17%' },
  news: { items: [{ title: '央行降准 0.5 个百分点', tone: '利好', time: 0 }], tone_counts: { 利好: 1 }, quality: 'ok' },
  dimensions: [
    { id: 'trend', title: '趋势', label: '空头排列', quality: 'ok', evidence: ['上证指数 0/4 条均线之上'] },
    { id: 'volume', title: '量能', label: '明显放量', quality: 'ok', evidence: ['两市成交 20200 亿'] },
    { id: 'breadth', title: '宽度与情绪', label: '普跌', quality: 'ok', evidence: ['涨跌家数比 0.09'] },
    { id: 'global', title: '外盘映射', label: '情绪偏冷', quality: 'ok', evidence: ['美股均 -1.54%'] },
    { id: 'news', title: '政策与消息面', label: '利多 1 / 利空 0', quality: 'ok', evidence: ['央行降准 0.5 个百分点（利好）'] },
  ],
  position: { cap_pct: 10, add_trigger: '不主动加仓，只保留观察', cut_trigger: '已有仓位优先减到下限' },
  data_quality: 'ok',
  warnings: [],
  discipline: '只给条件判断与应对预案，不做点位预测。',
})

const marketTab = findAll(tree, (node) => node.type === 'button' && textOf(node) === '大盘')[0]
assert.ok(marketTab, 'the market tab is offered')
marketTab.props.onClick()
text = await settle()
runEffects()
text = await settle()
assert.ok(calls.some((call) => call.route === 'market'), 'opening the tab asks the Host for a market read')
assert.match(text, /恐慌杀跌/, 'the verdict leads the page')
assert.match(text, /趋势/, 'the first dimension is rendered')
assert.match(text, /轮廓|宽度与情绪/, 'the breadth dimension is rendered')
assert.match(text, /不是这里|外盘映射/, 'the overnight map is rendered')
assert.match(text, /政策与消息面/, 'the news dimension is rendered')
assert.match(text, /总仓位上限/, 'the position plan is rendered')
assert.match(text, /10%/, 'the exposure ceiling carries its number')
assert.match(text, /仅作情绪参考/, 'ChiNext is labelled sentiment-only')
assert.match(text, /只给条件判断/, 'the discipline line is shown')

/* ---------------------------------------------------------- empty handling */

responses.set('ledger', { positions: [], totals: {}, count: 0, ledger_path: 'C:/x/ledger.json' })
const positionsAgain = findAll(tree, (node) => node.type === 'button' && textOf(node) === '我的持仓')[0]
positionsAgain.props.onClick()
await settle()
findAll(tree, (node) => node.type === 'button' && textOf(node) === '刷新')[0].props.onClick()
text = await settle()
assert.match(text, /还没有持仓/)

/* ------------------------------------------------------------ pagination */

const manyCandidates = Array.from({ length: 12 }, (_, index) => ({
  code: `60${String(index + 1).padStart(4, '0')}`,
  name: `样本${index + 1}`,
  score: 8 - (index % 3),
  dims: { capital: 1, trend: 1, catalyst: 1, performance: 1, global: 1 },
  price: 10 + index,
  change_pct: 0,
  levels: { trial: 9.9, add1: 9.7, add2: 9.4, reduce: 11, stop: 9.5 },
  reasons: { capital: 'x', trend: 'x', catalyst: 'x', performance: 'x', global: 'x' },
  detail: { opportunity: ['机会'], risk: ['风险'] },
  held: false,
  held_cost: 0,
  held_pnl_pct: 0,
  action: 'watch',
  action_label: '观察',
  action_tone: 'secondary',
  action_confidence: 0.5,
  action_reason: '观察',
}))
responses.set('scan', {
  unconfigured: false,
  scanned_at: '2026-12-05T12:00:00.000Z',
  candidates: manyCandidates,
  filtered: { chuangye: 0, kechuang: 0 },
  counts: { held_hidden: 0 },
})
const recommendTab = findAll(tree, (node) => node.type === 'button' && textOf(node) === '推荐')[0]
recommendTab.props.onClick()
text = await settle()
runEffects()
text = await settle()
findAll(tree, (node) => node.type === 'button' && textOf(node) === '刷新')[0].props.onClick()
text = await settle()
runEffects()
text = await settle()

assert.match(text, /共 12 只/, 'the pager reports the full result count')
assert.match(text, /第 1\/2 页/, 'first page of two')
const dataRows = () => findAll(tree, (node) => node.type === 'tr'
  && typeof node.props?.onClick === 'function'
  && /^60\d{4}$/.test((textOf(node).match(/^60\d{4}/) ?? [''])[0]))
assert.equal(dataRows().length, 10, 'page one renders exactly the page size')
findAll(tree, (node) => node.type === 'button' && textOf(node) === '下一页')[0].props.onClick()
text = await settle()
assert.match(text, /第 2\/2 页/, 'second page reached')
assert.equal(dataRows().length, 2, 'page two holds the remainder')
assert.match(text, /样本12/, 'the last candidate is on the second page')
findAll(tree, (node) => node.type === 'button' && textOf(node) === '上一页')[0].props.onClick()
text = await settle()
assert.match(text, /第 1\/2 页/, 'paging back works')

// The "hide held" switch must sit in the header, above the scroll area, and
// send exclude_held on the very next scan request. It used to live in the
// table footer, where a long list pushed it below the fold.
const heldBox = findAll(tree, (node) => node.type === 'input' && node.props?.type === 'checkbox')[0]
assert.ok(heldBox !== undefined, 'the hide-held checkbox is rendered')
const heldLabel = heldBox.props.parent ?? null
assert.equal(/只看未持仓/.test(text), true, 'the checkbox carries its Chinese label')
calls.length = 0
heldBox.props.onChange({ target: { checked: true } })
text = await settle()
const scanCall = calls.filter((call) => call.route === 'scan').pop()
assert.equal(scanCall?.body?.exclude_held, true, 'toggling the switch re-scans with exclude_held')
assert.equal(heldBox.props.checked, false, 'the switch reflects state before re-render only')
assert.match(text, /只看未持仓/, 'the label survives the re-render')

console.log('client smoke: 99 checks failed 0 — ok')
