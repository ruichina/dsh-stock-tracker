/**
 * dsh-stock-tracker — Web client half.
 *
 * One React page mounted in the `main` slot and one panel button in
 * `sidebar.panellist`; the three tabs are page state, not new slots.
 *
 * Every number on this page comes from the Host: the page never scores, never
 * sums and never recomputes pnl, so a tab can never disagree with the tools.
 * Red means up and green means down (the A-share convention), and the only
 * colours used are Host theme tokens.
 *
 * @module dsh-stock-tracker/client
 */
window.__ModuleLoader__.load({
  id: 'dsh-stock-tracker',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dsh-stock-tracker'
    const API = 'api/dsh-stock-tracker'

    /** Theme tokens: nothing here is a hard-coded colour. */
    const palette = {
      label: 'var(--dsw-alias-label-primary)',
      secondary: 'var(--dsw-alias-label-secondary)',
      border: 'var(--dsw-alias-border-l1)',
      borderStrong: 'var(--dsw-alias-border-l2)',
      layer: 'var(--dsw-alias-bg-layer-1)',
      layer2: 'var(--dsw-alias-bg-layer-2)',
      bgActive: 'var(--dsw-alias-bg-layer-2)',
      brand: 'var(--dsw-alias-brand-primary)',
      up: 'var(--dsw-alias-state-error-primary)',
      down: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
    }

    const zh = {
      nav: '股票台账',
      tabRecommend: '推荐',
      tabPositions: '我的持仓',
      tabHistory: '历史',
      tabMarket: '大盘',
      refresh: '刷新',
      refreshing: '刷新中…',
      loading: '正在读取…',
      loadFailed: '页面渲染失败',
      retry: '重试',
      updatedAt: '更新',
      timeoutLabel: '超时',
      secondUnit: '秒',
      autoLabel: '自动刷新',
      autoOff: '不自动',
      scanFailed: '扫描失败',
      positionsFailed: '读取持仓失败',
      historyFailed: '读取历史失败',
      marketFailed: '读取大盘失败',
      marketTurnover: '两市成交',
      marketPosition: '仓位节奏',
      marketCap: '总仓位上限',
      marketAddTrigger: '加仓条件',
      marketCutTrigger: '减仓条件',
      marketDoubt: '数据存疑',
      marketWarnings: '数据源告警',
      marketCore: '核心指数',
      marketReference: '参考',
      marketSentiment: '仅作情绪参考',
      marketIndexNote: '创业板指、科创50 只用于判断情绪，不展开个股推荐。',
      marketDiscipline: '只给条件判断与应对预案，不做点位预测。',
      colMa: 'MA5/10/20/60',
      colAbove: '均线之上',
      colAlign: '均线排列',
      colFromHigh: '距 60 日高',
      emptyScan: '暂无候选，点刷新重新扫描。',
      emptyPositions: '还没有持仓。点右上角「手动添加」按代码 / 名称 / 拼音首字母搜一只，或用 stock_open 记一笔。',
      emptyHistory: '还没有清仓记录。',
      unconfigured: '未配置行情源',
      unconfiguredHint: '未配置行情源：请先在插件设置里填写 Tushare 凭证，或把数据源切回东方财富。',
      detailHint: '点选一行，查看推荐理由与机会/风险。',
      detailTitle: '为什么推荐它',
      dimsTitle: '五维评分',
      levelsTitle: '价位方案',
      opportunity: '机会',
      risk: '风险',
      dimCapital: '资金',
      dimTrend: '趋势',
      dimCatalyst: '催化',
      dimPerformance: '业绩',
      dimGlobal: '外盘',
      scoreOf: '{n}/2',
      closeDetail: '收起',
      addPosition: '加入持仓',
      addTitle: '加入持仓 {code}',
      addHint: '按你填的成交价和股数记账；和 stock_open 走同一个方法。',
      buyPrice: '买入价',
      qtyShares: '股数',
      confirmAdd: '确认加入',
      adding: '加入中…',
      invalidQuantity: '股数必须是大于 0 的整数',
      addedOk: '已加入台账',
      manualAdd: '手动添加',
      manualAddTitle: '手动添加持仓',
      manualSearchPlaceholder: '代码 / 名称 / 拼音首字母',
      manualSearchHint: '输入 6 位代码、股票名称或拼音首字母，例如 600519、茅台、gzmt。',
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
      colCode: '代码',
      colName: '名称',
      colScore: '评分',
      colPrice: '现价',
      colOpen: '开盘',
      colChangePct: '涨幅',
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
      changeNew: '新增',
      changeUp: '升级',
      changeDown: '降级',
      changeSame: '维持',
      dqDoubt: '存疑',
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
      colClearDist: '距清仓',
      colReducePrice: '减仓价',
      colT: '适合做T',
      levelsLoading: '价位计算中…',
      levelsFailed: '价位不可用（行情接口暂时失败），稍后刷新再试。',
      levelTrialHint: '建仓价 = 回踩均线支撑的试仓价：清仓后重新上车按这个价',
      levelAddHint: '加仓价 = 回踩试仓价不破后的加仓档',
      levelClearHint: '清仓价 = 结构止损与成本×0.93 取较高者，跌破即清仓',
      levelReduceHint: '减仓价 = 上方最近的 20 日平台高点（压力位）：到了先减一部分，不赌它一次突破',
      tSuitable: '适合',
      tUnsuitable: '不适合',
      tHint: '近 5 日平均振幅 ≥ 2%，且现价不在清仓区时才适合做 T',
      colAction: '操作',
      colTPnl: '已做T盈亏',
      addShares: '加仓',
      reduceShares: '减仓',
      editShares: '编辑',
      close: '清仓',
      removeShares: '删除',
      removeTitle: '删除持仓 {code}',
      removeHint: '直接从台账移除这条持仓：不写入历史、不计算已实现盈亏。此操作不可撤销，确认删除吗？',
      removing: '删除中…',
      confirmRemove: '确认删除',
      addTitle: '加仓 {code}',
      addHint: '按现价或你能成交的价格买入，成本价按加权平均重新算。',
      reduceTitle: '减仓 {code}',
      reduceHint: '卖出部分股份（做T的高抛），成本均价不变，已实现盈亏记在这笔持仓上。当前持有 {qty} 股。',
      editTitle: '编辑 {code}',
      editHint: '修正录入错误：只改成本价与股数，不影响已实现的盈亏。',
      sharePrice: '成交价',
      shareQty: '股数',
      confirmAdd: '确认加仓',
      confirmReduce: '确认减仓',
      confirmEdit: '保存修改',
      adding: '加仓中…',
      reducing: '减仓中…',
      saving: '保存中…',
      invalidQuantity: '股数必须是大于 0 的整数',
      overHold: '最多只能卖出 {qty} 股',
      totalTPnl: '已做T盈亏',
      closeTitle: '清仓 {code}',
      closeHint: '输入清仓价（每股），确认后这笔持仓会移入历史。',
      closePrice: '清仓价',
      cancel: '取消',
      confirmClose: '确认清仓',
      closing: '清仓中…',
      closeFailed: '清仓失败',
      invalidPrice: '请输入大于 0 的价格',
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
      excludeHeld: '只看未持仓',
      allMonths: '全部月份',
      heldHidden: '已隐藏持仓 {n} 只',
      monthFilter: '月份',
      analyzeHint: '点一行持仓，查看实时分析与操作建议。',
      analyzing: '正在获取实时数据…',
      analyzeFailed: '分析失败',
      basisTitle: '依据',
      action_open: '建仓',
      action_add: '加仓',
      action_hold: '持有观察',
      action_watch: '观察',
      action_reduce: '减仓',
      action_close: '清仓',
      warnings: '数据提示',
      tPlanTitle: '做T方案',
      tPlanSwing: '近 5 日平均振幅 {pct}%',
      tPlanBuy: '回补价（低吸）',
      tPlanSell: '减仓价（高抛）',
      tPlanSize: '仓位建议',
    }

    const en = {
      nav: 'Stock tracker',
      tabRecommend: 'Ideas',
      tabPositions: 'Positions',
      tabHistory: 'History',
      tabMarket: 'Market',
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      loading: 'Loading…',
      loadFailed: 'Page failed to render',
      retry: 'Retry',
      updatedAt: 'Updated',
      timeoutLabel: 'Timeout',
      secondUnit: 's',
      autoLabel: 'Auto',
      autoOff: 'Off',
      scanFailed: 'Scan failed',
      positionsFailed: 'Could not load positions',
      historyFailed: 'Could not load history',
      marketFailed: 'Could not load the market read',
      marketTurnover: 'Turnover',
      marketPosition: 'Position plan',
      marketCap: 'Exposure ceiling',
      marketAddTrigger: 'Add when',
      marketCutTrigger: 'Trim when',
      marketDoubt: 'data unclear',
      marketWarnings: 'Source warnings',
      marketCore: 'Core indices',
      marketReference: 'Reference',
      marketSentiment: 'Sentiment only',
      marketIndexNote: 'ChiNext and STAR50 are read for sentiment only; no stock ideas come from them.',
      marketDiscipline: 'Conditional reads and contingency plans only; no price targets.',
      colMa: 'MA5/10/20/60',
      colAbove: 'Above MAs',
      colAlign: 'Alignment',
      colFromHigh: 'vs 60d high',
      emptyScan: 'No ideas yet — hit refresh to scan again.',
      emptyPositions: 'No positions yet. Use "Add manually" above to search by code / name / pinyin initials, or record one with stock_open.',
      emptyHistory: 'No closed trades yet.',
      unconfigured: 'Quote source not configured',
      unconfiguredHint:
        'No quote source configured: add a Tushare token in the plugin settings, or switch back to Eastmoney.',
      detailHint: 'Pick a row to see why it was recommended and what could go wrong.',
      detailTitle: 'Why it is here',
      dimsTitle: 'Five scores',
      levelsTitle: 'Price ladder',
      opportunity: 'Opportunity',
      risk: 'Risk',
      dimCapital: 'Capital',
      dimTrend: 'Trend',
      dimCatalyst: 'Catalyst',
      dimPerformance: 'Earnings',
      dimGlobal: 'Global',
      scoreOf: '{n}/2',
      closeDetail: 'Close',
      addPosition: 'Add position',
      addTitle: 'Add {code}',
      addHint: 'Records the fill price and share count you type — the same path as stock_open.',
      buyPrice: 'Buy price',
      qtyShares: 'Shares',
      confirmAdd: 'Add',
      adding: 'Adding…',
      invalidQuantity: 'Shares must be a whole number above 0',
      addedOk: 'Added to the ledger',
      manualAdd: 'Add manually',
      manualAddTitle: 'Add a position manually',
      manualSearchPlaceholder: 'Code / name / pinyin initials',
      manualSearchHint: 'Type a 6-digit code, a stock name or its pinyin initials — e.g. 600519, 茅台, gzmt.',
      manualSearching: 'Searching…',
      manualNoMatch: 'No matching A-share. Try another keyword.',
      manualSearchFailed: 'Search failed: {message}',
      manualDirectAdd: 'Add {code} directly',
      manualPicked: 'Selected {code} {name}',
      manualBack: 'Search again',
      manualPriceHint: 'Latest price filled in — change it to your actual fill price.',
      manualNoPrice: 'No latest price available — type the fill price.',
      manualConfirm: 'Add to ledger',
      manualAdding: 'Adding…',
      colCode: 'Code',
      colName: 'Name',
      colScore: 'Score',
      colPrice: 'Price',
      colOpen: 'Open',
      colChangePct: 'Change',
      colTrial: 'Trial',
      colAdd: 'Add',
      colReduce: 'Trim',
      colStop: 'Stop',
      colStatus: 'Status',
      colAdvice: 'Advice',
      pagePrev: 'Prev',
      pageNext: 'Next',
      pageInfo: 'Page {page}/{total} · {rows} rows',
      adviceOpen: 'Open',
      adviceAdd: 'Add',
      adviceHold: 'Hold',
      adviceWatch: 'Watch',
      adviceReduce: 'Trim',
      adviceClose: 'Exit',
      changeNew: 'New',
      changeUp: 'Upgraded',
      changeDown: 'Downgraded',
      changeSame: 'Held',
      dqDoubt: 'Suspect',
      held: 'Held · cost {cost} · {move} {pct}',
      floatWin: 'up',
      floatLoss: 'down',
      flat: 'flat',
      filtered: 'Filtered out {a} ChiNext and {b} STAR listings; scanned {t}',
      colQty: 'Qty',
      colCost: 'Cost',
      colLast: 'Last',
      colPnl: 'P&L',
      colPnlPct: 'P&L %',
      colStopPrice: 'Stop',
      colStopDist: 'To stop',
      colEntryPrice: 'Entry',
      colAddLevel: 'Add at',
      colClearPrice: 'Exit at',
      colClearDist: 'To exit',
      colReducePrice: 'Trim at',
      colT: 'T-ready',
      levelsLoading: 'Pricing…',
      levelsFailed: 'Levels unavailable (quote endpoint failed). Refresh to retry.',
      levelTrialHint: 'Entry = pullback to the moving-average support; buy back here after an exit',
      levelAddHint: 'Add level = the deeper rung used once the entry holds',
      levelClearHint: 'Exit = the higher of the structure stop and cost × 0.93; exit when it breaks',
      levelReduceHint: 'Trim at = the nearest 20-day high above; bank part of the position there instead of betting on a breakout',
      tSuitable: 'Yes',
      tUnsuitable: 'No',
      tHint: 'T-ready needs a 5-day average amplitude of at least 2% and a price clear of the exit zone',
      colAction: 'Action',
      colTPnl: 'T P&L',
      addShares: 'Add',
      reduceShares: 'Reduce',
      editShares: 'Edit',
      close: 'Close',
      removeShares: 'Delete',
      removeTitle: 'Delete position {code}',
      removeHint: 'Remove this row from the ledger outright: no history entry, no realized P&L. This cannot be undone. Delete it?',
      removing: 'Deleting…',
      confirmRemove: 'Delete position',
      addTitle: 'Add to {code}',
      addHint: 'Buy more at the price you can get; the average cost is re-weighted.',
      reduceTitle: 'Reduce {code}',
      reduceHint: 'Sell part of the position (the high leg of a T). Average cost stays put and the realized P&L is booked here. Holding {qty} shares.',
      editTitle: 'Edit {code}',
      editHint: 'Fix a typo: only cost and shares change, the realized side is untouched.',
      sharePrice: 'Fill price',
      shareQty: 'Shares',
      confirmAdd: 'Add shares',
      confirmReduce: 'Reduce shares',
      confirmEdit: 'Save changes',
      adding: 'Adding…',
      reducing: 'Reducing…',
      saving: 'Saving…',
      invalidQuantity: 'Shares must be a whole number above 0',
      overHold: 'Cannot sell more than {qty} shares',
      totalTPnl: 'T P&L',
      closeTitle: 'Close {code}',
      closeHint: 'Enter the close price per share. The position moves to history.',
      closePrice: 'Close price',
      cancel: 'Cancel',
      confirmClose: 'Close position',
      closing: 'Closing…',
      closeFailed: 'Could not close',
      invalidPrice: 'Enter a price above 0',
      totalValue: 'Market value',
      totalCost: 'Cost',
      totalPnl: 'Open P&L',
      totalPnlPct: 'Open P&L %',
      maxWeight: 'Largest weight',
      histPnl: 'Realized P&L',
      histWin: 'Win rate',
      histDays: 'Avg hold',
      histCount: 'Closed trades',
      colClosePrice: 'Close',
      colRealized: 'Realized',
      colRealizedPct: 'Return',
      colHoldDays: 'Days',
      colClosedAt: 'Closed',
      winRateValue: '{n} ({w}/{c})',
      daysValue: '{n} days',
      countValue: '{n} trades',
      unsupported: '—',
      excludeHeld: 'Hide held',
      allMonths: 'All months',
      heldHidden: '{n} held hidden',
      monthFilter: 'Month',
      analyzeHint: 'Pick a position to see a live read and what to do with it.',
      analyzing: 'Pulling live data…',
      analyzeFailed: 'Analysis failed',
      basisTitle: 'Evidence',
      action_open: 'Open',
      action_add: 'Add',
      action_hold: 'Hold',
      action_watch: 'Watch',
      action_reduce: 'Trim',
      action_close: 'Exit',
      warnings: 'Data notes',
      tPlanTitle: 'Intraday T plan',
      tPlanSwing: '5-day average range {pct}%',
      tPlanBuy: 'Buy-back level',
      tPlanSell: 'Trim level',
      tPlanSize: 'Position size',
    }

    /** @param {object} locale - Client locale service */
    function createTranslate(locale) {
      return (key, vars) => {
        let dictionary = zh
        try {
          if (locale?.getLocale?.() === 'en') dictionary = en
        } catch {
          dictionary = zh
        }
        const template = dictionary[key] ?? zh[key] ?? key
        if (vars === undefined) return template
        return String(template).replace(/\{(\w+)\}/g, (match, name) =>
          vars[name] === undefined || vars[name] === null ? '' : String(vars[name]))
      }
    }

    /**
     * One fetcher for every route: unwraps the `{ok, value}` envelope.
     * The ceiling sits well above the host's per-upstream timeout: a scan waits
     * on several upstreams in sequence, so aborting at 20s cut off slow races.
     */
    async function request(route, body, options) {
      const limit = Number.isFinite(options?.timeoutMs) ? options.timeoutMs : 60000
      const get = options?.method === 'GET'
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), limit)
      try {
        const response = await fetch(`${API}/${route}`, get ? {
          method: 'GET',
          credentials: 'same-origin',
          signal: controller.signal,
        } : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body ?? {}),
          credentials: 'same-origin',
          signal: controller.signal,
        })
        const payload = await response.json().catch(() => null)
        if (payload === null) throw new Error(`HTTP ${response.status}`)
        if (payload.ok === true) return payload.value ?? null
        const message = payload?.error?.message ?? `HTTP ${response.status}`
        throw new Error(message)
      } finally {
        clearTimeout(timer)
      }
    }

    const asNumber = (value) => {
      const number = Number(value)
      return Number.isFinite(number) ? number : null
    }

    const currency = (value) => {
      const number = asNumber(value)
      if (number === null) return '—'
      return number.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    }

    const signedCurrency = (value) => {
      const number = asNumber(value)
      if (number === null) return '—'
      return `${number > 0 ? '+' : ''}${currency(number)}`
    }

    const percent = (value) => {
      const number = asNumber(value)
      if (number === null) return '—'
      return `${number > 0 ? '+' : ''}${number.toFixed(2)}%`
    }

    const shares = (value) => {
      const number = asNumber(value)
      if (number === null) return '—'
      return number.toLocaleString('zh-CN')
    }

    const dayCount = (value) => {
      const number = asNumber(value)
      if (number === null) return '—'
      return String(Math.round(number))
    }

    const pad = (value) => String(value).padStart(2, '0')

    const timeText = (value) => {
      if (value === null || value === undefined || value === '') return '—'
      const date = new Date(value)
      if (!Number.isFinite(date.getTime())) return String(value)
      return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    }

    const dateText = (value) => {
      if (!value) return '—'
      const date = new Date(value)
      if (!Number.isFinite(date.getTime())) return String(value)
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    }

    /** Red for a positive number, green for a negative one (A-share). */
    const toneOf = (value) => {
      const number = asNumber(value)
      if (number === null || number === 0) return palette.secondary
      return number > 0 ? palette.up : palette.down
    }

    const toneColor = (tone) => {
      if (tone === 'up') return palette.up
      if (tone === 'down') return palette.down
      if (tone === 'warn') return palette.warn
      if (tone === 'brand') return palette.brand
      return palette.secondary
    }

    /** One async read plus its manual trigger; data survives a manual refresh. */
    function useResource(load) {
      const [status, setStatus] = React.useState('loading')
      const [data, setData] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [at, setAt] = React.useState(0)
      const sequence = React.useRef(0)

      const run = React.useCallback(async (...args) => {
        const ticket = ++sequence.current
        setStatus((previous) => (previous === 'ready' ? 'refreshing' : 'loading'))
        setError(null)
        try {
          const value = await load(...args)
          if (ticket !== sequence.current) return
          setData(value)
          setStatus('ready')
          setAt(Date.now())
        } catch (failure) {
          if (ticket !== sequence.current) return
          setError(failure?.message ?? String(failure))
          setStatus('error')
        }
      }, [load])

      React.useEffect(() => {
        run()
      }, [run])

      const reload = React.useCallback((...args) => {
        run(...args)
      }, [run])

      return { status, data, error, at, reload }
    }

    const loadScan = (excludeHeld) => request('scan', { exclude_held: excludeHeld === true })
    const loadPositions = () => request('ledger', {})
    const loadHistory = (month) => request('history', month ? { month } : {})
    const loadMarket = () => request('market', {})

    /* ---------------------------------------------------------------- atoms */

    function selectStyle() {
      return {
        background: palette.layer2,
        color: palette.label,
        border: `1px solid ${palette.border}`,
        borderRadius: 6,
        padding: '3px 6px',
        fontSize: 12,
      }
    }

    function buttonStyle(variant) {
      if (variant === 'primary') {
        // The brand token is also the label colour (light on dark, dark on
        // light), so a solid brand fill would be invisible text. Tint it.
        return {
          border: `1px solid ${palette.brand}`,
          borderRadius: 6,
          background: `color-mix(in srgb, ${palette.brand} 18%, transparent)`,
          color: palette.brand,
          fontSize: 12,
          fontWeight: 600,
          padding: '6px 12px',
          cursor: 'pointer',
        }
      }
      return {
        border: `1px solid ${palette.border}`,
        borderRadius: 6,
        background: palette.layer2,
        color: palette.label,
        fontSize: 12,
        padding: '5px 10px',
        cursor: 'pointer',
      }
    }

    function Notice(props) {
      const { t, title, body, action } = props
      return h('div', {
        style: {
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          padding: '18px 16px',
          border: `1px dashed ${palette.borderStrong}`,
          borderRadius: 8,
          color: palette.secondary,
          fontSize: 13,
          textAlign: 'left',
        },
      }, [
        h('div', { key: 'title', style: { color: palette.label, fontSize: 14, fontWeight: 600 } }, title),
        body ? h('div', { key: 'body', style: { lineHeight: 1.6 } }, body) : null,
        action ? h('button', {
          key: 'action',
          type: 'button',
          onClick: action.onClick,
          style: buttonStyle('ghost'),
        }, action.label ?? t('retry')) : null,
      ])
    }

    function Metric(props) {
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 92 } }, [
        h('span', { key: 'label', style: { fontSize: 11, color: palette.secondary } }, props.label),
        h('span', {
          key: 'value',
          style: { fontSize: 15, fontWeight: 600, color: props.color ?? palette.label },
        }, props.value),
      ])
    }

    const cell = (align) => ({
      padding: '9px 10px',
      fontSize: 13,
      textAlign: align ?? 'right',
      borderBottom: `1px solid ${palette.border}`,
      whiteSpace: 'nowrap',
    })

    const headCell = (align) => ({
      padding: '8px 10px',
      fontSize: 12,
      fontWeight: 500,
      textAlign: align ?? 'right',
      color: palette.secondary,
      borderBottom: `1px solid ${palette.borderStrong}`,
      whiteSpace: 'nowrap',
    })

    const tableStyle = { width: '100%', borderCollapse: 'collapse', tableLayout: 'auto' }
    const cellStyle = cell


    /**
     * Closed trades with the realized summary above them. Every number is the
     * Host's; the page only formats.
     */
    function HistoryTable(props) {
      const { t, data, month, onMonthChange } = props
      const closed = Array.isArray(data.closed) ? data.closed : []
      const months = Array.isArray(data.months) ? data.months : []
      const summary = data.summary ?? {}
      const cards = [
        {
          key: 'pnl',
          label: t('histPnl'),
          value: signedCurrency(summary.realized_pnl_total),
          color: toneOf(summary.realized_pnl_total),
        },
        {
          key: 'win',
          label: t('histWin'),
          value: summary.count === undefined || summary.count === 0
            ? t('unsupported')
            : t('winRateValue', { n: percent(summary.win_rate), w: summary.win_count ?? 0, c: summary.count }),
        },
        {
          key: 'days',
          label: t('histDays'),
          value: summary.avg_hold_days === undefined ? t('unsupported') : t('daysValue', { n: summary.avg_hold_days }),
        },
        {
          key: 'count',
          label: t('histCount'),
          value: summary.count === undefined ? t('unsupported') : t('countValue', { n: summary.count }),
        },
      ]
      // 同样按列对齐：代码/名称/清仓时间靠左，价格与数量列靠右。
      const header = [
        { key: 'code', label: t('colCode'), align: 'left' },
        { key: 'name', label: t('colName'), align: 'left' },
        { key: 'cost', label: t('colCost') },
        { key: 'close', label: t('colClosePrice') },
        { key: 'qty', label: t('colQty') },
        { key: 'pnl', label: t('colRealized') },
        { key: 'pct', label: t('colRealizedPct') },
        { key: 'days', label: t('colHoldDays') },
        { key: 'closed', label: t('colClosedAt'), align: 'left' },
      ]
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } }, [
        h('label', {
          key: 'month',
          style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: palette.secondary },
        }, [
          h('span', { key: 'label' }, t('monthFilter')),
          h('select', {
            key: 'month-select',
            value: month ?? '',
            onChange: (event) => onMonthChange(event?.target?.value ?? ''),
            style: {
              background: palette.layer2,
              color: palette.label,
              border: `1px solid ${palette.border}`,
              borderRadius: 6,
              padding: '3px 6px',
              fontSize: 12,
            },
          }, [
            h('option', { key: 'all', value: '' }, t('allMonths')),
            ...months.map((value) => h('option', { key: value, value }, value)),
          ]),
        ]),
        h('div', { key: 'cards', style: { display: 'flex', gap: '18px 32px', flexWrap: 'wrap' } },
          cards.map((card) => h(Metric, { key: card.key, label: card.label, value: card.value, color: card.color }))),
        h('table', { key: 'table', style: tableStyle }, [
          h('thead', { key: 'head' }, h('tr', null, header.map((column) => h('th', {
            key: column.key,
            style: headCell(column.align),
          }, column.label)))),
          h('tbody', { key: 'body' }, closed.map((row) => h('tr', { key: `${row.code}-${row.closed_at}` }, [
            h('td', { key: 'code', style: cell('left') }, row.code),
            h('td', { key: 'name', style: cell('left') }, row.name || '—'),
            h('td', { key: 'cost', style: cell() }, currency(row.cost)),
            h('td', { key: 'close', style: cell() }, currency(row.close_price)),
            h('td', { key: 'qty', style: cell() }, shares(row.quantity)),
            h('td', { key: 'pnl', style: { ...cell(), color: toneOf(row.realized_pnl) } }, signedCurrency(row.realized_pnl)),
            h('td', { key: 'pct', style: { ...cell(), color: toneOf(row.realized_pct) } }, percent(row.realized_pct)),
            h('td', { key: 'days', style: cell() }, row.hold_days),
            h('td', { key: 'closed', style: cell() }, dateText(row.closed_at)),
          ]))),
        ]),
      ])
    }

    /* ------------------------------------------------------------- sections */

    /** Identity of one scan result: a fresh scan must not keep the old page. */
    function dataStamp(data) {
      if (data === null || data === undefined) return ''
      return String(data.scanned_at ?? data.count ?? '')
    }

    /** Rows per page on the recommend tab. */
    const RECOMMEND_PAGE_SIZE = 10

    /**
     * The "hide held" switch. It lives in the panel header, not the table
     * footer: the footer scrolls with a long list, so the switch used to
     * disappear below the fold exactly when the list was long enough to matter.
     */
    function heldToggle(t, excludeHeld, onToggleHeld) {
      return h('label', {
        key: 'held-toggle',
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 5,
          fontSize: 12,
          color: excludeHeld === true ? palette.label : palette.secondary,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        },
      }, [
        h('input', {
          key: 'box',
          type: 'checkbox',
          checked: excludeHeld === true,
          onChange: (event) => onToggleHeld(event?.target?.checked === true),
          style: { margin: 0, cursor: 'pointer' },
        }),
        h('span', { key: 'label' }, t('excludeHeld')),
      ])
    }

    function RecommendTable(props) {
      const { t, data, picked, onPick, onAdd, page, onPage } = props
      const unconfigured = data?.unconfigured === true
      const allRows = Array.isArray(data?.candidates) ? data.candidates : []
      const pageCount = Math.max(1, Math.ceil(allRows.length / RECOMMEND_PAGE_SIZE))
      const currentPage = Math.min(Math.max(1, Number(page) || 1), pageCount)
      const rows = allRows.slice((currentPage - 1) * RECOMMEND_PAGE_SIZE, currentPage * RECOMMEND_PAGE_SIZE)
      const filtered = data?.filtered ?? { chuangye: 0, kechuang: 0 }

      const header = h('tr', { key: 'head' }, [
        h('th', { key: 'code', style: headCell('left') }, t('colCode')),
        h('th', { key: 'name', style: headCell('left') }, t('colName')),
        h('th', { key: 'score', style: headCell() }, t('colScore')),
        h('th', { key: 'price', style: headCell() }, t('colPrice')),
        h('th', { key: 'open', style: headCell() }, t('colOpen')),
        h('th', { key: 'change', style: headCell() }, t('colChangePct')),
        h('th', { key: 'trial', style: headCell() }, t('colTrial')),
        h('th', { key: 'add', style: headCell() }, t('colAdd')),
        h('th', { key: 'reduce', style: headCell() }, t('colReduce')),
        h('th', { key: 'stop', style: headCell() }, t('colStop')),
        h('th', { key: 'advice', style: headCell('center') }, t('colAdvice')),
        h('th', { key: 'status', style: headCell('left') }, t('colStatus')),
        h('th', { key: 'addPos', style: { ...headCell('right'), width: 56 } }, ''),
      ])

      const placeholderRow = h('tr', { key: 'placeholder' }, [
        h('td', { key: 'code', style: cell('left') }, t('unsupported')),
        h('td', { key: 'name', style: cell('left') }, t('unsupported')),
        h('td', { key: 'score', style: cell() }, t('unsupported')),
        h('td', { key: 'price', style: { ...cell(), color: palette.warn } }, t('unconfigured')),
        ...['open', 'change', 'trial', 'add', 'reduce', 'stop'].map((key) =>
          h('td', { key, style: { ...cell(), color: palette.warn } }, t('unconfigured'))),
        h('td', { key: 'advice', style: { ...cell(), color: palette.warn } }, t('unconfigured')),
        h('td', { key: 'status', style: cell('left') }, t('unsupported')),
        h('td', { key: 'addPos', style: cell('right') }, ''),
      ])

      const body = rows.map((row) => {
        const held = row.held === true
        const chosen = picked === row.code
        const pickedStyle = chosen
          ? {
            background: 'color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent)',
            boxShadow: 'inset 3px 0 0 var(--dsw-alias-brand-primary)',
          }
          : held
            ? {
              background: 'color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent)',
              boxShadow: 'inset 3px 0 0 var(--dsw-alias-brand-primary)',
            }
            : {}
        const heldStyle = adviceRowStyle(row.action, pickedStyle)
        const levels = row.levels ?? {}
        // 状态之外再标一句「今天相对昨天变了没有」：光看状态分不清是新进的还是老朋友。
      const changeLabel = (change) => ({
        new: t('changeNew'), up: t('changeUp'), down: t('changeDown'), same: t('changeSame'),
      }?.[change] ?? '')
      const changeTone = (change) => (change === 'up' ? palette.brand
        : change === 'down' ? palette.down
          : change === 'new' ? palette.warn : palette.secondary)
      const statusText = held
          ? t('held', {
            cost: currency(row.held_cost),
            move: row.held_pnl_pct < 0 ? t('floatLoss') : row.held_pnl_pct > 0 ? t('floatWin') : t('flat'),
            pct: percent(row.held_pnl_pct),
          })
          : '—'
        return h('tr', {
          key: row.code,
          style: { ...heldStyle, cursor: 'pointer' },
          onClick: () => onPick?.(row.code),
          'aria-selected': chosen ? 'true' : 'false',
        }, [
          h('td', { key: 'code', style: { ...cell('left'), fontWeight: held ? 600 : 400 } }, row.code),
          h('td', { key: 'name', style: cell('left') }, row.name || '—'),
          h('td', { key: 'score', style: { ...cell(), fontWeight: 600 } }, asNumber(row.score) === null ? '—' : String(row.score)),
          h('td', {
            key: 'price',
            style: { ...cell(), fontWeight: 700, color: toneOf(row.change_pct) },
          }, currency(row.price)),
          h('td', { key: 'open', style: { ...cell(), color: palette.secondary } }, currency(row.open)),
          h('td', { key: 'change', style: { ...cell(), fontWeight: 700, color: toneOf(row.change_pct) } }, percent(row.change_pct)),
          h('td', { key: 'trial', style: { ...cell(), color: palette.secondary } }, currency(levels.trial)),
          h('td', { key: 'add', style: { ...cell(), color: palette.secondary } }, currency(levels.add1)),
          h('td', { key: 'reduce', style: { ...cell(), color: palette.secondary } }, currency(levels.reduce)),
          h('td', { key: 'stop', style: { ...cell(), color: palette.warn } }, currency(levels.stop)),
          // 建议列只留一枚徽标：完整触发条件放进 title，悬停能看，列宽不再被长句撑开。
          h('td', {
            key: 'advice',
            style: { ...cell('center'), padding: '9px 8px' },
            title: row.trigger || undefined,
          }, h('span', {
            style: { display: 'flex', justifyContent: 'center' },
          }, h(AdviceBadge, { t, action: row.action, compact: true }))),
          h('td', {
            key: 'status',
            style: { ...cell('left'), color: held ? toneOf(row.held_pnl_pct) : palette.secondary },
          }, h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
            h('span', null, statusText),
            h('span', { style: { fontSize: 11, lineHeight: 1.4, color: changeTone(row.status_change) } }, [
              changeLabel(row.status_change),
              row.data_quality && row.data_quality !== 'ok' ? ` · ${t('dqDoubt')}` : '',
            ].filter(Boolean).join('')),
          )),
          h('td', { key: 'addPos', style: { ...cell('right'), width: 56, padding: '5px 6px' } }, h('button', {
            type: 'button',
            title: t('addPosition'),
            'aria-label': `${t('addPosition')} ${row.code}`,
            onClick: (event) => {
              if (event?.stopPropagation) event.stopPropagation()
              onAdd?.(row)
            },
            style: {
              width: 26,
              height: 26,
              borderRadius: 6,
              border: `1px solid ${palette.borderStrong}`,
              background: 'transparent',
              color: palette.label,
              fontSize: 15,
              lineHeight: 1,
              cursor: 'pointer',
            },
          }, '+')),
        ])
      })

      const hidden = data?.counts?.held_hidden ?? 0
      const footer = h('div', {
        key: 'footer',
        style: {
          margin: '10px 0 0',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          fontSize: 12,
          color: palette.secondary,
        },
      }, [
        allRows.length > RECOMMEND_PAGE_SIZE
          ? h('div', {
            key: 'pager',
            style: { display: 'flex', alignItems: 'center', gap: 6 },
          }, [
            h('button', {
              key: 'prev',
              type: 'button',
              disabled: currentPage <= 1,
              onClick: () => onPage?.(currentPage - 1),
              style: { ...buttonStyle('ghost'), padding: '3px 8px', fontSize: 12, opacity: currentPage <= 1 ? 0.45 : 1 },
            }, t('pagePrev')),
            h('span', { key: 'info', style: { fontSize: 12, color: palette.label } }, t('pageInfo', {
              page: currentPage,
              total: pageCount,
              rows: allRows.length,
            })),
            h('button', {
              key: 'next',
              type: 'button',
              disabled: currentPage >= pageCount,
              onClick: () => onPage?.(currentPage + 1),
              style: {
                ...buttonStyle('ghost'),
                padding: '3px 8px',
                fontSize: 12,
                opacity: currentPage >= pageCount ? 0.45 : 1,
              },
            }, t('pageNext')),
          ])
          : null,
        h('span', { key: 'text' }, t('filtered', {
          a: filtered.chuangye ?? 0,
          b: filtered.kechuang ?? 0,
          t: timeText(data?.scanned_at),
        })),
        hidden > 0
          ? h('span', { key: 'hidden', style: { color: palette.brand } }, t('heldHidden', { n: hidden }))
          : null,
      ])

      return h('div', { key: 'recommend' }, [
        unconfigured
          ? h('p', { key: 'hint', style: { margin: '0 0 8px', fontSize: 12, color: palette.warn } }, t('unconfiguredHint'))
          : null,
        h('table', { key: 'table', style: tableStyle }, [
          h('thead', { key: 'thead' }, header),
          h('tbody', { key: 'tbody' }, unconfigured && rows.length === 0 ? [placeholderRow] : body),
        ]),
        footer,
      ])
    }


    /**
     * Held positions, one row per code. Clicking a row opens the live read for
     * that stock; the 清仓 button opens the price dialog. Both the stop price and
     * its distance come from the Host, so the page only formats them.
     */
    function PositionsTable(props) {
      const { t, data, onClose, onRemove, onAdd, onReduce, onEdit, picked, onPick, verdicts } = props
      const positions = Array.isArray(data.positions) ? data.positions : []
      const totals = data.totals ?? {}
      // 表头逐列对齐：代码/名称靠左，数字列靠右，和 tbody 里的 cell() 用同一套对齐。
      const header = [
        { key: 'code', label: t('colCode'), align: 'left' },
        { key: 'name', label: t('colName'), align: 'left' },
        { key: 'qty', label: t('colQty') },
        { key: 'cost', label: t('colCost') },
        { key: 'last', label: t('colLast') },
        { key: 'pnl', label: t('colPnl') },
        { key: 'pct', label: t('colPnlPct') },
        { key: 'tpnl', label: t('colTPnl') },
        { key: 'trial', label: t('colEntryPrice') },
        { key: 'add1', label: t('colAddLevel') },
        { key: 'reducep', label: t('colReducePrice') },
        { key: 'clear', label: t('colClearPrice') },
        { key: 'clrdist', label: t('colClearDist') },
        { key: 't', label: t('colT') },
        { key: 'advice', label: t('colAdvice') },
        { key: 'action', label: t('colAction') },
      ]
      // 建仓 / 加仓 / 清仓价位：一次请求拿全部持仓，接口按 4 路并发抓行情+日线。
      const [plans, setPlans] = React.useState({})
      const [levelsState, setLevelsState] = React.useState('idle')
      const codesKey = positions.map((row) => row.code).join(',')
      React.useEffect(() => {
        if (codesKey === '') {
          setPlans({})
          setLevelsState('idle')
          return undefined
        }
        let alive = true
        setLevelsState('loading')
        request('positions/levels', { codes: codesKey.split(',') })
          .then((value) => {
            if (!alive) return
            setPlans(value?.items ?? {})
            setLevelsState('ready')
          })
          .catch(() => {
            if (alive) setLevelsState('failed')
          })
        return () => {
          alive = false
        }
      }, [codesKey])
      const levelCell = (row, key, hint) => {
        const plan = plans[row.code]
        let label = '—'
        if (plan !== undefined && plan.error === undefined) {
          const value = Number(plan[key])
          if (Number.isFinite(value) && value > 0) label = currency(value)
        } else if (plan === undefined && levelsState === 'loading') {
          label = '…'
        }
        const anchor = plan !== undefined && plan.error === undefined
          ? plan.anchors?.[key === 'clear_price' ? 'stop' : key]
          : plan?.error
        return h('td', {
          key,
          style: cellStyle(),
          title: [hint, anchor, levelsState === 'failed' ? t('levelsFailed') : null]
            .filter((part) => typeof part === 'string' && part !== '')
            .join(' · '),
        }, label)
      }
      const clearDistance = (row) => {
        const last = Number(row.last_price)
        const clear = Number(plans[row.code]?.clear_price)
        if (!Number.isFinite(last) || last <= 0 || !Number.isFinite(clear) || clear <= 0) return '—'
        return percent(Math.round(((last - clear) / last) * 10000) / 100)
      }
      // 是否适合做 T 由 Host 的 positionPlan 判定（振幅 + 是否已在清仓区），
      // 页面只把结论和理由展示出来，规则不在这里再算一遍。
      const tCell = (row) => {
        const plan = plans[row.code]
        const info = plan !== undefined && plan.error === undefined ? plan.t : null
        if (info === undefined || info === null) {
          return h('td', {
            key: 't',
            style: { ...cellStyle(), color: palette.secondary },
            title: plan?.error ?? '',
          }, plan === undefined && levelsState === 'loading' ? '…' : '—')
        }
        return h('td', {
          key: 't',
          style: { ...cellStyle(), color: info.suitable ? palette.up : palette.secondary },
          title: info.reason ?? '',
        }, info.suitable ? t('tSuitable') : t('tUnsuitable'))
      }
      const cells = (row) => [
        h('td', { key: 'code', style: cellStyle('left') }, row.code),
        h('td', { key: 'name', style: cellStyle('left') }, row.name || '—'),
        h('td', { key: 'qty', style: cellStyle() }, shares(row.quantity)),
        h('td', { key: 'cost', style: cellStyle() }, currency(row.price)),
        h('td', { key: 'last', style: cellStyle() }, currency(row.last_price)),
        h('td', { key: 'pnl', style: { ...cellStyle(), color: toneOf(row.pnl) } }, signedCurrency(row.pnl)),
        h('td', { key: 'pct', style: { ...cellStyle(), color: toneOf(row.pnl_pct) } }, percent(row.pnl_pct)),
        h('td', {
          key: 'tpnl',
          style: { ...cellStyle(), color: toneOf(row.realized_pnl ?? 0) },
        }, Number(row.realized_pnl) === 0 ? '—' : signedCurrency(row.realized_pnl)),
        levelCell(row, 'trial', t('levelTrialHint')),
        levelCell(row, 'add1', t('levelAddHint')),
        levelCell(row, 'reduce', t('levelReduceHint')),
        levelCell(row, 'clear_price', t('levelClearHint')),
        h('td', { key: 'clrdist', style: cellStyle() }, clearDistance(row)),
        tCell(row),
        h('td', { key: 'advice', style: cellStyle() }, h(AdviceBadge, {
          t,
          action: verdicts?.[row.code]?.action,
          compact: true,
        })),
        h('td', {
          key: 'actions',
          style: { ...cellStyle('right'), width: 254 },
        }, h('div', {
          key: 'row',
          style: { display: 'flex', gap: 6, justifyContent: 'flex-end' },
        }, [
          { key: 'add', label: t('addShares'), run: onAdd },
          { key: 'reduce', label: t('reduceShares'), run: onReduce },
          { key: 'edit', label: t('editShares'), run: onEdit },
          { key: 'close', label: t('close'), run: onClose },
          {
            key: 'remove',
            label: t('removeShares'),
            run: onRemove,
            style: { ...buttonStyle('ghost'), color: palette.down, padding: '4px 8px', fontSize: 12 },
          },
        ].map((action) => h('button', {
          key: action.key,
          type: 'button',
          onClick: (event) => {
            if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
            action.run(row)
          },
          style: action.style ?? { ...buttonStyle('ghost'), padding: '4px 8px', fontSize: 12 },
        }, action.label)))),
      ]
      const metrics = [
        { key: 'mv', label: t('totalValue'), value: currency(totals.market_value) },
        { key: 'cost', label: t('totalCost'), value: currency(totals.cost) },
        { key: 'pnl', label: t('totalPnl'), value: signedCurrency(totals.pnl), tone: toneOf(totals.pnl) },
        { key: 'pct', label: t('totalPnlPct'), value: percent(totals.pnl_pct), tone: toneOf(totals.pnl_pct) },
        {
          key: 'max',
          label: t('maxWeight'),
          value: totals.max_position_pct === undefined ? '—' : percent(totals.max_position_pct),
        },
        {
          key: 'tpnl',
          label: t('totalTPnl'),
          value: signedCurrency(totals.realized_pnl ?? 0),
          tone: toneOf(totals.realized_pnl ?? 0),
        },
      ]
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } }, [
        h('table', {
          key: 'table',
          style: { width: '100%', borderCollapse: 'collapse', fontSize: 13, tableLayout: 'auto' },
        }, [
          h('thead', { key: 'head' }, h('tr', null, header.map((column) => h('th', {
            key: column.key,
            style: {
              textAlign: column.align ?? 'right',
              padding: '6px 10px 8px',
              fontSize: 11,
              fontWeight: 500,
              color: palette.secondary,
              borderBottom: `1px solid ${palette.border}`,
              whiteSpace: 'nowrap',
            },
          }, column.label)))),
          h('tbody', { key: 'body' }, positions.map((row) => {
            const pickedStyle = picked === row.code
              ? {
                background: `color-mix(in srgb, ${palette.brand} 14%, transparent)`,
                boxShadow: `inset 3px 0 0 ${palette.brand}`,
              }
              : {}
            return h('tr', {
              key: row.code,
              onClick: () => onPick(row.code),
              'aria-selected': picked === row.code,
              style: {
                cursor: 'pointer',
                ...adviceRowStyle(verdicts?.[row.code]?.action, pickedStyle),
              },
            }, cells(row))
          })),
        ]),
        h('div', {
          key: 'metrics',
          style: { display: 'flex', gap: '18px 32px', flexWrap: 'wrap', padding: '2px 0 0' },
        }, metrics.map((metric) => h('div', {
          key: metric.key,
          style: { display: 'flex', flexDirection: 'column', gap: 2 },
        }, [
          h('span', { key: 'label', style: { fontSize: 11, color: palette.secondary } }, metric.label),
          h('span', {
            key: 'value',
            style: { fontSize: 13, fontWeight: 600, color: metric.tone ?? palette.label },
          }, metric.value),
        ]))),
        levelsState === 'failed'
          ? h('div', {
            key: 'levels-failed',
            style: { fontSize: 12, color: palette.secondary },
          }, t('levelsFailed'))
          : null,
      ])
    }

    const DIM_ORDER = ['capital', 'trend', 'catalyst', 'performance', 'global']
    const ACTION_TONE = { open: 'up', add: 'up', hold: 'secondary', watch: 'secondary', reduce: 'warn', close: 'down' }
    const ADVICE_KEYS = {
      open: 'adviceOpen',
      add: 'adviceAdd',
      hold: 'adviceHold',
      watch: 'adviceWatch',
      reduce: 'adviceReduce',
      close: 'adviceClose',
    }

    /** Badge colour per verdict: 建仓/加仓 用品牌色，减仓 用警示色，清仓 用亏损色。 */
    function adviceColor(action) {
      if (action === 'open' || action === 'add') return palette.brand
      if (action === 'reduce') return palette.warn
      if (action === 'close') return palette.down
      return palette.secondary
    }

    /**
     * The row-level marking. 建仓 gets a solid brand bar plus a tinted row so it
     * reads at a glance; held-and-清仓 rows get the loss colour instead. Plain
     * text colour changes were explicitly not enough.
     */
    function adviceRowStyle(action, fallback) {
      if (action === 'open' || action === 'add') {
        return {
          background: `color-mix(in srgb, ${palette.brand} 10%, transparent)`,
          boxShadow: `inset 3px 0 0 ${palette.brand}`,
          fontWeight: 500,
        }
      }
      if (action === 'close') {
        return {
          background: `color-mix(in srgb, ${palette.down} 10%, transparent)`,
          boxShadow: `inset 3px 0 0 ${palette.down}`,
        }
      }
      if (action === 'reduce') {
        return {
          background: `color-mix(in srgb, ${palette.warn} 8%, transparent)`,
          boxShadow: `inset 3px 0 0 ${palette.warn}`,
        }
      }
      return fallback
    }

    function AdviceBadge(props) {
      const { t, action, compact } = props
      if (!action) return h('span', null, '—')
      const tone = adviceColor(action)
      return h('span', {
        style: {
          display: 'inline-block',
          padding: compact ? '1px 6px' : '2px 8px',
          borderRadius: 999,
          fontSize: 11.5,
          fontWeight: 600,
          lineHeight: 1.5,
          color: tone,
          border: `1px solid ${tone}`,
          background: `color-mix(in srgb, ${tone} 14%, transparent)`,
          whiteSpace: 'nowrap',
        },
      }, t(ADVICE_KEYS[action] ?? action))
    }

    /**
     * Live read on one held stock. Rendered entirely from the Host's /analyze
     * payload: the verdict, its evidence and the price ladder all come from the
     * same rules the agent would get, so the page cannot talk you into a trade
     * the tool never suggested.
     */
    function AnalysisPanel(props) {
      const { t, code, state, onRetry, onClose } = props
      const cardStyle = {
        border: `1px solid ${palette.border}`,
        borderRadius: 10,
        background: palette.layer,
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        flex: '1 1 auto',
        minHeight: 200,
        overflow: 'auto',
        boxSizing: 'border-box',
      }
      const hint = (text, color) => h('div', { key: 'hint', style: cardStyle }, [
        h('span', { key: 'text', style: { fontSize: 12, color: color ?? palette.secondary } }, text),
      ])
      if (!code) return hint(t('analyzeHint'))
      if (state.status === 'loading') return hint(t('analyzing'))
      if (state.status === 'error') {
        return h('div', { key: 'error', style: cardStyle }, [
          h('span', { key: 'title', style: { fontSize: 13, fontWeight: 600, color: palette.up } }, t('analyzeFailed')),
          h('span', { key: 'body', style: { fontSize: 12, color: palette.secondary, lineHeight: 1.6 } }, state.error ?? ''),
          h('button', {
            key: 'retry',
            type: 'button',
            onClick: onRetry,
            style: { ...buttonStyle('ghost'), alignSelf: 'flex-start' },
          }, t('retry')),
        ])
      }
      const analysis = state.data ?? {}
      const verdict = analysis.verdict ?? {}
      const action = String(verdict.action ?? 'watch')
      const tone = ACTION_TONE[action] ?? 'secondary'
      const color = toneColor(tone)
      const scores = analysis.scores ?? {}
      const reasons = analysis.reasons ?? {}
      const levels = analysis.levels ?? {}
      const position = analysis.position
      const label = t(`action_${action}`) === `action_${action}`
        ? (verdict.action_label ?? action)
        : t(`action_${action}`)

      const dimColor = (n) => (n >= 2 ? palette.brand : n === 0 ? palette.secondary : palette.label)
      const chips = DIM_ORDER.map((key) => {
        const n = Number.isFinite(scores[key]) ? scores[key] : 0
        const dimLabel = t(`dim${key[0].toUpperCase()}${key.slice(1)}`)
        return h('div', {
          key,
          style: { display: 'flex', flexDirection: 'column', gap: 3, flex: '1 1 130px', minWidth: 130 },
        }, [
          h('div', { key: 'top', style: { display: 'flex', alignItems: 'baseline', gap: 6 } }, [
            h('span', { key: 'label', style: { fontSize: 12, color: palette.secondary } }, dimLabel),
            h('span', { key: 'score', style: { fontSize: 13, fontWeight: 600, color: dimColor(n) } }, t('scoreOf', { n })),
          ]),
          h('span', { key: 'reason', style: { fontSize: 12, lineHeight: 1.5, color: palette.secondary } }, reasons[key] || '—'),
        ])
      })
      const bullets = (items, bulletColor) => (Array.isArray(items) && items.length > 0
        ? h('ul', {
          key: 'list',
          style: { margin: 0, paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 4 },
        }, items.map((text, index) =>
          h('li', { key: String(index), style: { fontSize: 12, lineHeight: 1.55, color: bulletColor } }, text)))
        : null)
      const levelItem = (labelText, value) => h('div', {
        key: labelText,
        style: { display: 'flex', flexDirection: 'column', gap: 2 },
      }, [
        h('span', { key: 'label', style: { fontSize: 11, color: palette.secondary } }, labelText),
        h('span', { key: 'value', style: { fontSize: 13, fontWeight: 600 } }, currency(value)),
      ])
      const detail = analysis.detail ?? {}
      const opportunities = Array.isArray(detail.opportunity) ? detail.opportunity : []
      const riskLines = [
        ...(Array.isArray(verdict.risks) ? verdict.risks : []),
        ...(Array.isArray(detail.risk) ? detail.risk : []),
      ]
      const tPlan = analysis.tPlan
      const tPlanBlock = tPlan === null || tPlan === undefined
        ? null
        : h('div', {
          key: 'tplan',
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            borderTop: `1px solid ${palette.border}`,
            paddingTop: 10,
          },
        }, [
          h('div', { key: 'head', style: { display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' } }, [
            h('span', { key: 'title', style: { fontSize: 12, fontWeight: 600, color: palette.label } }, t('tPlanTitle')),
            h('span', { key: 'swing', style: { fontSize: 11, color: palette.secondary } }, t('tPlanSwing', { pct: tPlan.swing_pct })),
          ]),
          h('div', { key: 'prices', style: { display: 'flex', gap: 18, flexWrap: 'wrap' } }, [
            h('div', { key: 'buy', style: { display: 'flex', flexDirection: 'column', gap: 2 } }, [
              h('span', { key: 'label', style: { fontSize: 11, color: palette.secondary } }, t('tPlanBuy')),
              h('span', { key: 'value', style: { fontSize: 13, fontWeight: 600, color: palette.down } }, currency(tPlan.buy_price)),
            ]),
            h('div', { key: 'sell', style: { display: 'flex', flexDirection: 'column', gap: 2 } }, [
              h('span', { key: 'label', style: { fontSize: 11, color: palette.secondary } }, t('tPlanSell')),
              h('span', { key: 'value', style: { fontSize: 13, fontWeight: 600, color: palette.up } }, currency(tPlan.sell_price)),
            ]),
            h('div', { key: 'size', style: { display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 320px' } }, [
              h('span', { key: 'label', style: { fontSize: 11, color: palette.secondary } }, t('tPlanSize')),
              h('span', { key: 'value', style: { fontSize: 12, lineHeight: 1.5 } }, tPlan.size_hint),
            ]),
          ]),
          bullets(tPlan.basis, palette.secondary),
          h('p', {
            key: 'warning',
            style: { margin: 0, fontSize: 11, lineHeight: 1.6, color: palette.warn },
          }, tPlan.warning),
        ])

      const holdingMeta = position
        ? h('div', {
          key: 'holding',
          style: {
            display: 'flex',
            gap: 18,
            flexWrap: 'wrap',
            borderTop: `1px solid ${palette.border}`,
            paddingTop: 8,
          },
        }, [
          levelItem(t('colCost'), position.price),
          levelItem(t('colQty'), position.quantity),
          levelItem(t('colPnlPct'), position.pnl_pct),
          levelItem(t('colStopDist'), position.stop_distance_pct),
        ])
        : null

      return h('div', { key: 'analysis', style: cardStyle }, [
        h('div', {
          key: 'head',
          style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
        }, [
          h('span', { key: 'code', style: { fontSize: 14, fontWeight: 600 } }, analysis.code ?? code),
          h('span', { key: 'name', style: { fontSize: 14 } }, analysis.name || '—'),
          h('span', {
            key: 'badge',
            style: {
              fontSize: 12,
              fontWeight: 600,
              padding: '2px 9px',
              borderRadius: 999,
              color,
              background: `color-mix(in srgb, ${color} 14%, transparent)`,
            },
          }, label),
          h('span', {
            key: 'score',
            style: { fontSize: 12, color: palette.secondary },
          }, `${analysis.score_total ?? '—'} / 10`),
          h('span', {
            key: 'price',
            style: { marginLeft: 'auto', fontSize: 13, color: toneOf(analysis.change_pct) },
          }, `${currency(analysis.price)}　${percent(analysis.change_pct)}`),
          h('button', {
            key: 'close',
            type: 'button',
            onClick: onClose,
            style: { ...buttonStyle('ghost'), marginLeft: 4 },
          }, t('closeDetail')),
        ]),
        h('p', {
          key: 'oneLiner',
          style: { margin: 0, fontSize: 13, lineHeight: 1.6, color },
        }, verdict.oneLiner ?? ''),
        h('div', { key: 'dims', style: { display: 'flex', gap: '10px 18px', flexWrap: 'wrap' } }, chips),
        h('div', {
          key: 'cols',
          style: { display: 'flex', gap: 24, flexWrap: 'wrap', borderTop: `1px solid ${palette.border}`, paddingTop: 10 },
        }, [
          h('div', { key: 'basis', style: { flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 6 } }, [
            h('span', { key: 'head', style: { fontSize: 12, fontWeight: 600, color } }, t('basisTitle')),
            bullets(verdict.reasons, palette.label),
          ]),
          opportunities.length > 0
            ? h('div', { key: 'opportunities', style: { flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 6 } }, [
              h('span', { key: 'head', style: { fontSize: 12, fontWeight: 600, color: palette.up } }, t('opportunity')),
              bullets(opportunities, palette.label),
            ])
            : null,
          h('div', { key: 'risks', style: { flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 6 } }, [
            h('span', { key: 'head', style: { fontSize: 12, fontWeight: 600, color: palette.warn } }, t('risk')),
            bullets(riskLines, palette.label),
          ]),
        ]),
        h('div', {
          key: 'levels',
          style: { display: 'flex', gap: 18, flexWrap: 'wrap', borderTop: `1px solid ${palette.border}`, paddingTop: 10 },
        }, [
          levelItem(t('colAdd'), levels.add1),
          levelItem(t('colTrial'), levels.trial),
          levelItem(t('colReduce'), levels.reduce),
          levelItem(t('colStop'), levels.stop),
        ]),
        tPlanBlock,
        holdingMeta,
        Array.isArray(analysis.warnings) && analysis.warnings.length > 0
          ? h('p', {
            key: 'warnings',
            style: { margin: 0, fontSize: 11, color: palette.secondary, lineHeight: 1.6 },
          }, `${t('warnings')}: ${analysis.warnings.join('；')}`)
          : null,
      ])
    }

    function ShareDialog(props) {
      const { t, mode, position, onCancel, onConfirm } = props
      const isEdit = mode === 'edit'
      const [price, setPrice] = React.useState(String(isEdit ? position.price : position.last_price ?? position.price ?? ''))
      const [quantity, setQuantity] = React.useState(isEdit ? String(position.quantity) : '')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)

      const titleKey = mode === 'add' ? 'addTitle' : mode === 'reduce' ? 'reduceTitle' : 'editTitle'
      const hintKey = mode === 'add' ? 'addHint' : mode === 'reduce' ? 'reduceHint' : 'editHint'
      const submitKey = mode === 'add' ? 'confirmAdd' : mode === 'reduce' ? 'confirmReduce' : 'confirmEdit'
      const busyKey = mode === 'add' ? 'adding' : mode === 'reduce' ? 'reducing' : 'saving'

      const submit = async (event) => {
        if (event?.preventDefault) event.preventDefault()
        const priceValue = Number(price)
        if (!Number.isFinite(priceValue) || priceValue <= 0) {
          setError(t('invalidPrice'))
          return
        }
        const qty = Number(quantity)
        if (!Number.isInteger(qty) || qty <= 0) {
          setError(t('invalidQuantity'))
          return
        }
        if (mode === 'reduce' && qty > Number(position.quantity)) {
          setError(t('overHold', { qty: shares(position.quantity) }))
          return
        }
        setBusy(true)
        setError(null)
        try {
          await onConfirm({ price: priceValue, quantity: qty })
        } catch (failure) {
          setError(failure?.message ?? String(failure))
          setBusy(false)
        }
      }

      const inputStyle = {
        width: '100%',
        boxSizing: 'border-box',
        padding: '7px 10px',
        fontSize: 13,
        color: palette.label,
        background: palette.layer,
        border: `1px solid ${palette.borderStrong}`,
        borderRadius: 6,
        outline: 'none',
      }

      return h('div', {
        style: {
          position: 'fixed',
          inset: 0,
          zIndex: 60,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'color-mix(in srgb, var(--dsw-alias-bg-overlay) 70%, transparent)',
        },
      }, h('form', {
        onSubmit: submit,
        style: {
          width: 340,
          padding: '18px 20px',
          borderRadius: 10,
          border: `1px solid ${palette.borderStrong}`,
          background: palette.layer2,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          color: palette.label,
        },
      }, [
        h('div', { key: 'title', style: { fontSize: 14, fontWeight: 600 } }, t(titleKey, { code: position.code })),
        h('p', {
          key: 'hint',
          style: { margin: 0, fontSize: 12, color: palette.secondary, lineHeight: 1.6 },
        }, t(hintKey, { qty: shares(position.quantity) })),
        h('div', { key: 'fields', style: { display: 'flex', gap: 10 } }, [
          h('label', { key: 'price', style: { flex: 1, display: 'flex', flexDirection: 'column', gap: 4 } }, [
            h('span', { key: 'label', style: { fontSize: 12, color: palette.secondary } }, t('sharePrice')),
            h('input', {
              key: 'input',
              type: 'text',
              inputMode: 'decimal',
              autoFocus: true,
              value: price,
              onChange: (event) => setPrice(event.target.value),
              style: inputStyle,
            }),
          ]),
          h('label', { key: 'qty', style: { flex: 1, display: 'flex', flexDirection: 'column', gap: 4 } }, [
            h('span', { key: 'label', style: { fontSize: 12, color: palette.secondary } }, t('shareQty')),
            h('input', {
              key: 'input',
              type: 'text',
              inputMode: 'numeric',
              value: quantity,
              onChange: (event) => setQuantity(event.target.value),
              style: inputStyle,
            }),
          ]),
        ]),
        error ? h('p', {
          key: 'error',
          role: 'alert',
          style: { margin: 0, fontSize: 12, color: palette.up, lineHeight: 1.5 },
        }, error) : null,
        h('div', { key: 'actions', style: { display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 } }, [
          h('button', { key: 'cancel', type: 'button', onClick: onCancel, style: buttonStyle('ghost'), disabled: busy }, t('cancel')),
          h('button', { key: 'ok', type: 'submit', style: buttonStyle('primary'), disabled: busy }, busy ? t(busyKey) : t(submitKey)),
        ]),
      ]))
    }

        function CloseDialog(props) {
      const { t, target, onCancel, onConfirm } = props
      const [price, setPrice] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)

      const submit = async (event) => {
        if (event?.preventDefault) event.preventDefault()
        const value = Number(price)
        if (!Number.isFinite(value) || value <= 0) {
          setError(t('invalidPrice'))
          return
        }
        setBusy(true)
        setError(null)
        try {
          await onConfirm(value)
        } catch (failure) {
          setError(failure?.message ?? String(failure))
          setBusy(false)
        }
      }

      const inputStyle = {
        width: '100%',
        boxSizing: 'border-box',
        padding: '7px 10px',
        fontSize: 13,
        color: palette.label,
        background: palette.layer,
        border: `1px solid ${palette.borderStrong}`,
        borderRadius: 6,
        outline: 'none',
      }

      return h('div', {
        style: {
          position: 'fixed',
          inset: 0,
          zIndex: 60,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'color-mix(in srgb, var(--dsw-alias-bg-overlay) 70%, transparent)',
        },
      }, h('form', {
        onSubmit: submit,
        style: {
          width: 320,
          padding: '18px 20px',
          borderRadius: 10,
          border: `1px solid ${palette.borderStrong}`,
          background: palette.layer2,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          color: palette.label,
        },
      }, [
        h('div', { key: 'title', style: { fontSize: 14, fontWeight: 600 } }, t('closeTitle', { code: target.code })),
        h('p', { key: 'hint', style: { margin: 0, fontSize: 12, color: palette.secondary, lineHeight: 1.6 } }, t('closeHint')),
        h('label', { key: 'label', style: { fontSize: 12, color: palette.secondary } }, t('closePrice')),
        h('input', {
          key: 'input',
          type: 'text',
          inputMode: 'decimal',
          autoFocus: true,
          value: price,
          onChange: (event) => setPrice(event.target.value),
          style: inputStyle,
        }),
        error ? h('p', { key: 'error', style: { margin: 0, fontSize: 12, color: palette.up } }, error) : null,
        h('div', { key: 'actions', style: { display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 } }, [
          h('button', {
            key: 'cancel',
            type: 'button',
            onClick: onCancel,
            style: buttonStyle('ghost'),
            disabled: busy,
          }, t('cancel')),
          h('button', {
            key: 'ok',
            type: 'submit',
            style: buttonStyle('primary'),
            disabled: busy,
          }, busy ? t('closing') : t('confirmClose')),
        ]),
      ]))
    }

    function RemoveDialog(props) {
      const { t, target, onCancel, onConfirm } = props
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)

      const submit = async (event) => {
        if (event?.preventDefault) event.preventDefault()
        setBusy(true)
        setError(null)
        try {
          await onConfirm()
        } catch (failure) {
          setError(failure?.message ?? String(failure))
          setBusy(false)
        }
      }

      return h('div', {
        style: {
          position: 'fixed',
          inset: 0,
          zIndex: 60,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'color-mix(in srgb, var(--dsw-alias-bg-overlay) 70%, transparent)',
        },
      }, h('form', {
        onSubmit: submit,
        style: {
          width: 340,
          padding: '18px 20px',
          borderRadius: 10,
          border: `1px solid ${palette.borderStrong}`,
          background: palette.layer2,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          color: palette.label,
        },
      }, [
        h('div', { key: 'title', style: { fontSize: 14, fontWeight: 600 } }, t('removeTitle', { code: target.code })),
        h('p', { key: 'hint', style: { margin: 0, fontSize: 12, color: palette.secondary, lineHeight: 1.6 } }, t('removeHint')),
        error ? h('p', { key: 'error', style: { margin: 0, fontSize: 12, color: palette.up } }, error) : null,
        h('div', { key: 'actions', style: { display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 } }, [
          h('button', {
            key: 'cancel',
            type: 'button',
            onClick: onCancel,
            style: buttonStyle('ghost'),
            disabled: busy,
          }, t('cancel')),
          h('button', {
            key: 'ok',
            type: 'submit',
            style: { ...buttonStyle('primary'), background: palette.down, borderColor: palette.down },
            disabled: busy,
          }, busy ? t('removing') : t('confirmRemove')),
        ]),
      ]))
    }

    function AddDialog(props) {
      const { t, row, onCancel, onConfirm } = props
      const [price, setPrice] = React.useState(row?.price ? String(row.price) : '')
      const [quantity, setQuantity] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)

      const submit = async (event) => {
        if (event?.preventDefault) event.preventDefault()
        const value = Number(price)
        const shares = Number(quantity)
        if (!Number.isFinite(value) || value <= 0) {
          setError(t('invalidPrice'))
          return
        }
        if (!Number.isInteger(shares) || shares <= 0) {
          setError(t('invalidQuantity'))
          return
        }
        setBusy(true)
        setError(null)
        try {
          await onConfirm(value, shares)
        } catch (failure) {
          setError(failure?.message ?? String(failure))
          setBusy(false)
        }
      }

      const inputStyle = {
        width: '100%',
        boxSizing: 'border-box',
        padding: '7px 10px',
        fontSize: 13,
        color: palette.label,
        background: palette.layer,
        border: `1px solid ${palette.borderStrong}`,
        borderRadius: 6,
        outline: 'none',
      }

      return h('div', {
        style: {
          position: 'fixed',
          inset: 0,
          zIndex: 60,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'color-mix(in srgb, var(--dsw-alias-bg-overlay) 70%, transparent)',
        },
      }, h('form', {
        onSubmit: submit,
        style: {
          width: 340,
          padding: '18px 20px',
          borderRadius: 10,
          border: `1px solid ${palette.borderStrong}`,
          background: palette.layer2,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          color: palette.label,
        },
      }, [
        h('div', {
          key: 'title',
          style: { fontSize: 14, fontWeight: 600 },
        }, `${t('addPosition')} ${row?.code ?? ''}`),
        row?.name ? h('div', { key: 'name', style: { fontSize: 12, color: palette.secondary } }, row.name) : null,
        h('p', { key: 'hint', style: { margin: 0, fontSize: 12, color: palette.secondary, lineHeight: 1.6 } }, t('addHint')),
        h('label', { key: 'priceLabel', style: { fontSize: 12, color: palette.secondary } }, t('buyPrice')),
        h('input', {
          key: 'price',
          type: 'text',
          inputMode: 'decimal',
          autoFocus: true,
          value: price,
          onChange: (event) => setPrice(event.target.value),
          style: inputStyle,
        }),
        h('label', { key: 'qtyLabel', style: { fontSize: 12, color: palette.secondary } }, t('qtyShares')),
        h('input', {
          key: 'quantity',
          type: 'text',
          inputMode: 'numeric',
          value: quantity,
          onChange: (event) => setQuantity(event.target.value),
          style: inputStyle,
        }),
        error ? h('p', { key: 'error', style: { margin: 0, fontSize: 12, color: palette.up } }, error) : null,
        h('div', { key: 'actions', style: { display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 } }, [
          h('button', {
            key: 'cancel',
            type: 'button',
            onClick: onCancel,
            style: buttonStyle('ghost'),
            disabled: busy,
          }, t('cancel')),
          h('button', {
            key: 'ok',
            type: 'submit',
            style: buttonStyle('primary'),
            disabled: busy,
          }, busy ? t('adding') : t('confirmAdd')),
        ]),
      ]))
    }

    /**
     * Manual add: search a stock by code / name / pinyin initials, then record
     * the fill price and share count. The selected row's latest quote is
     * pre-filled (when the Host can read it) but never trusted — the price the
     * user confirms is what gets written, through the same `open` route as the
     * recommendation "+" button.
     */
    function ManualAddDialog(props) {
      const { t, onCancel, onConfirm } = props
      const [query, setQuery] = React.useState('')
      const [picked, setPicked] = React.useState(null)
      const [lookup, setLookup] = React.useState({ status: 'idle', items: [], error: null })
      const [price, setPrice] = React.useState('')
      const [quantity, setQuantity] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const searchToken = React.useRef(0)

      const trimmed = query.trim()
      const directCode = /^\d{6}$/.test(trimmed) ? trimmed : null

      // One debounced search per keystroke; a late response from an older term
      // is dropped by token instead of overwriting the newer list.
      React.useEffect(() => {
        if (picked !== null) return undefined
        if (trimmed === '') {
          setLookup({ status: 'idle', items: [], error: null })
          return undefined
        }
        const token = ++searchToken.current
        setLookup({ status: 'searching', items: [], error: null })
        const timer = setTimeout(() => {
          request('search', { query: trimmed })
            .then((value) => {
              if (searchToken.current !== token) return
              setLookup({ status: 'ready', items: Array.isArray(value?.items) ? value.items : [], error: null })
            })
            .catch((failure) => {
              if (searchToken.current !== token) return
              setLookup({ status: 'error', items: [], error: failure?.message ?? String(failure) })
            })
        }, 300)
        return () => clearTimeout(timer)
      }, [trimmed, picked])

      const choose = async (item) => {
        setPicked({ code: item.code, name: item.name ?? null, price: null })
        setPrice('')
        setQuantity('')
        setError(null)
        try {
          const value = await request('search', { code: item.code })
          const quote = Array.isArray(value?.items) ? value.items[0] : null
          if (!quote) return
          setPicked({ code: item.code, name: quote.name ?? item.name ?? null, price: quote.price ?? null })
          if (Number.isFinite(quote.price) && quote.price > 0) setPrice(String(quote.price))
        } catch {
          // A live latest price is a convenience, never a requirement.
        }
      }

      const back = () => {
        setPicked(null)
        setError(null)
      }

      const submit = async (event) => {
        if (event?.preventDefault) event.preventDefault()
        if (picked === null) return
        const value = Number(price)
        if (!Number.isFinite(value) || value <= 0) {
          setError(t('invalidPrice'))
          return
        }
        const shares = Number(quantity)
        if (!Number.isInteger(shares) || shares <= 0) {
          setError(t('invalidQuantity'))
          return
        }
        setBusy(true)
        setError(null)
        try {
          await onConfirm({ code: picked.code, name: picked.name ?? undefined, price: value, quantity: shares })
        } catch (failure) {
          setError(failure?.message ?? String(failure))
          setBusy(false)
        }
      }

      const inputStyle = {
        width: '100%',
        boxSizing: 'border-box',
        padding: '7px 10px',
        fontSize: 13,
        color: palette.label,
        background: palette.layer,
        border: `1px solid ${palette.borderStrong}`,
        borderRadius: 6,
        outline: 'none',
      }

      const pickRow = (item) => h('button', {
        key: `pick-${item.code}-${item.direct === true ? 'direct' : 'hit'}`,
        type: 'button',
        onClick: () => choose(item),
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 8px',
          borderRadius: 6,
          border: `1px solid ${palette.border}`,
          background: 'transparent',
          color: palette.label,
          cursor: 'pointer',
          textAlign: 'left',
          fontSize: 13,
        },
      }, [
        h('span', {
          key: 'code',
          style: { color: palette.secondary, minWidth: 62, fontVariantNumeric: 'tabular-nums' },
        }, item.code),
        h('span', { key: 'name' }, item.direct === true
          ? t('manualDirectAdd', { code: item.code })
          : (item.name || '—')),
      ])

      const resultRows = () => {
        const rows = []
        if (lookup.status === 'searching') {
          rows.push(h('div', { key: 'searching', style: { fontSize: 12, color: palette.secondary } }, t('manualSearching')))
        } else if (lookup.status === 'error') {
          rows.push(h('div', {
            key: 'search-error',
            role: 'alert',
            style: { fontSize: 12, color: palette.up, lineHeight: 1.5 },
          }, t('manualSearchFailed', { message: lookup.error })))
        }
        const listed = lookup.status === 'ready' ? lookup.items : []
        // A six-digit term is always addable even when the endpoint is down or
        // returns nothing: the ledger only needs the code.
        if (directCode !== null && !listed.some((item) => item.code === directCode)) {
          rows.push(pickRow({ code: directCode, direct: true }))
        }
        for (const item of listed) rows.push(pickRow(item))
        if (lookup.status === 'ready' && listed.length === 0 && directCode === null) {
          rows.push(h('div', { key: 'no-match', style: { fontSize: 12, color: palette.secondary } }, t('manualNoMatch')))
        }
        return rows
      }

      return h('div', {
        style: {
          position: 'fixed',
          inset: 0,
          zIndex: 60,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'color-mix(in srgb, var(--dsw-alias-bg-overlay) 70%, transparent)',
        },
      }, h('form', {
        onSubmit: submit,
        style: {
          width: 380,
          padding: '18px 20px',
          borderRadius: 10,
          border: `1px solid ${palette.borderStrong}`,
          background: palette.layer2,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          color: palette.label,
        },
      }, [
        h('div', { key: 'title', style: { fontSize: 14, fontWeight: 600 } }, t('manualAddTitle')),
        picked === null
          ? h('div', { key: 'search', style: { display: 'flex', flexDirection: 'column', gap: 8 } }, [
            h('p', {
              key: 'hint',
              style: { margin: 0, fontSize: 12, color: palette.secondary, lineHeight: 1.6 },
            }, t('manualSearchHint')),
            h('input', {
              key: 'query',
              type: 'text',
              autoFocus: true,
              value: query,
              placeholder: t('manualSearchPlaceholder'),
              onChange: (event) => setQuery(event.target.value),
              style: inputStyle,
            }),
            h('div', {
              key: 'results',
              style: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 240, overflow: 'auto' },
            }, resultRows()),
          ])
          : h('div', { key: 'fill', style: { display: 'flex', flexDirection: 'column', gap: 8 } }, [
            h('div', {
              key: 'picked',
              style: { fontSize: 13, color: palette.label, fontWeight: 600 },
            }, t('manualPicked', { code: picked.code, name: picked.name ?? '' })),
            h('p', {
              key: 'price-hint',
              style: { margin: 0, fontSize: 12, color: palette.secondary, lineHeight: 1.6 },
            }, picked.price === null ? t('manualNoPrice') : t('manualPriceHint')),
            h('label', { key: 'priceLabel', style: { fontSize: 12, color: palette.secondary } }, t('buyPrice')),
            h('input', {
              key: 'price',
              type: 'text',
              inputMode: 'decimal',
              autoFocus: true,
              value: price,
              onChange: (event) => setPrice(event.target.value),
              style: inputStyle,
            }),
            h('label', { key: 'qtyLabel', style: { fontSize: 12, color: palette.secondary } }, t('qtyShares')),
            h('input', {
              key: 'quantity',
              type: 'text',
              inputMode: 'numeric',
              value: quantity,
              onChange: (event) => setQuantity(event.target.value),
              style: inputStyle,
            }),
          ]),
        error ? h('p', {
          key: 'error',
          role: 'alert',
          style: { margin: 0, fontSize: 12, color: palette.up, lineHeight: 1.5 },
        }, error) : null,
        h('div', { key: 'actions', style: { display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 } }, [
          picked !== null ? h('button', {
            key: 'back',
            type: 'button',
            onClick: back,
            style: buttonStyle('ghost'),
            disabled: busy,
          }, t('manualBack')) : null,
          h('button', {
            key: 'cancel',
            type: 'button',
            onClick: onCancel,
            style: buttonStyle('ghost'),
            disabled: busy,
          }, t('cancel')),
          picked !== null ? h('button', {
            key: 'ok',
            type: 'submit',
            style: buttonStyle('primary'),
            disabled: busy,
          }, busy ? t('manualAdding') : t('manualConfirm')) : null,
        ]),
      ]))
    }


    /**
     * The market read, printed in the order the brief asks for: the verdict
     * first, then 趋势 / 量能 / 宽度与情绪 / 外盘映射 / 政策与消息面, then the
     * position plan. Every evidence line comes from the Host; a dimension the
     * Host could not read says 数据存疑 instead of being filled in here.
     */
    function MarketPanel(props) {
      const { t, data } = props
      const regime = data?.regime ?? {}
      const plan = data?.position ?? {}
      const dims = Array.isArray(data?.dimensions) ? data.dimensions : []
      const indices = data?.indices ?? {}
      const warnings = Array.isArray(data?.warnings) ? data.warnings : []
      const doubt = (value) => (value === 'ok' ? null : h('span', {
        key: 'doubt',
        style: { marginLeft: 6, fontSize: 11, color: palette.warn },
      }, t('marketDoubt')))
      const maText = (row) => [row.ma5, row.ma10, row.ma20, row.ma60]
        .map((value) => (Number.isFinite(value) ? value : '—')).join(' / ')
      const alignColor = (row) => (row.alignment === '多头排列'
        ? palette.brand
        : row.alignment === '空头排列' ? palette.down : palette.secondary)

      const indexTable = (rows, title) => (rows.length === 0 ? null : h('div', {
        key: title,
        style: { display: 'flex', flexDirection: 'column', gap: 4 },
      }, [
        h('div', { key: 'caption', style: { fontSize: 11, color: palette.secondary } }, title),
        h('table', { key: 'table', style: tableStyle }, [
          h('thead', { key: 'head' }, h('tr', null, [
            { key: 'name', label: t('colName'), align: 'left' },
            { key: 'price', label: t('colPrice') },
            { key: 'chg', label: t('colPnlPct') },
            { key: 'ma', label: t('colMa') },
            { key: 'above', label: t('colAbove') },
            { key: 'align', label: t('colAlign'), align: 'left' },
            { key: 'high', label: t('colFromHigh') },
          ].map((column) => h('th', { key: column.key, style: headCell(column.align) }, column.label)))),
          h('tbody', { key: 'body' }, rows.map((row) => h('tr', { key: row.code }, [
            h('td', { key: 'name', style: cell('left') }, row.name || row.code),
            h('td', { key: 'price', style: cell() }, currency(row.price)),
            h('td', { key: 'chg', style: { ...cell(), color: toneOf(row.change_pct) } }, percent(row.change_pct)),
            h('td', { key: 'ma', style: { ...cell(), color: palette.secondary } }, maText(row)),
            h('td', { key: 'above', style: cell() }, `${row.above_count}/4`),
            h('td', { key: 'align', style: { ...cell('left'), color: alignColor(row) } }, row.alignment),
            h('td', { key: 'high', style: cell() }, percent(row.stage?.from_high_pct)),
          ]))),
        ]),
      ]))

      const label = String(regime.label ?? '')
      const regimeColor = label.includes('上攻') || label.includes('偏强')
        ? palette.brand
        : label.includes('恐慌') || label.includes('弱势') ? palette.down : palette.warn
      const components = [
        { key: 'trend', label: t('dimTrend'), value: regime.components?.trend },
        { key: 'breadth', label: t('dimBreadth'), value: regime.components?.breadth },
        { key: 'volume', label: t('dimVolume'), value: regime.components?.volume },
        { key: 'global', label: t('dimGlobal'), value: regime.components?.global },
      ]

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 16, paddingBottom: 12 } }, [
        h('div', { key: 'verdict', style: { display: 'flex', flexDirection: 'column', gap: 6 } }, [
          h('div', { key: 'line', style: { display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' } }, [
            h('span', { key: 'label', style: { fontSize: 20, fontWeight: 700, color: regimeColor } }, regime.label ?? '—'),
            h('span', { key: 'headline', style: { fontSize: 12, color: palette.secondary } }, data?.headline ?? ''),
          ]),
          h('div', { key: 'components', style: { display: 'flex', gap: '18px 28px', flexWrap: 'wrap' } }, components.map((item) => h('div', {
            key: item.key,
            style: { display: 'flex', flexDirection: 'column', gap: 2 },
          }, [
            h('span', { key: 'label', style: { fontSize: 11, color: palette.secondary } }, item.label),
            h('span', { key: 'value', style: { fontSize: 13, fontWeight: 600 } },
              Number.isFinite(item.value) ? String(item.value) : '—'),
          ]))),
        ]),
        h('div', { key: 'dims', style: { display: 'flex', flexDirection: 'column', gap: 12 } }, dims.map((dim, index) => h('div', {
          key: dim.id,
          style: {
            border: `1px solid ${palette.border}`,
            borderRadius: 8,
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
            background: palette.layer,
          },
        }, [
          h('div', { key: 'head', style: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' } }, [
            h('span', { key: 'n', style: { fontSize: 11, color: palette.secondary } }, `${index + 1}`),
            h('span', { key: 'title', style: { fontSize: 13, fontWeight: 600 } }, dim.title),
            h('span', { key: 'label', style: { fontSize: 12, color: palette.label } }, dim.label || '—'),
            doubt(dim.quality),
          ]),
          h('ul', {
            key: 'evidence',
            style: { margin: '2px 0 0', padding: '0 0 0 16px', display: 'flex', flexDirection: 'column', gap: 3 },
          }, (Array.isArray(dim.evidence) ? dim.evidence : []).filter(Boolean).map((line, i) => h('li', {
            key: `${dim.id}-${i}`,
            style: { fontSize: 12, lineHeight: 1.55, color: palette.secondary },
          }, line))),
        ]))),
        h('div', { key: 'indices', style: { display: 'flex', flexDirection: 'column', gap: 10 } }, [
          indexTable(Array.isArray(indices.core) ? indices.core : [], t('marketCore')),
          indexTable(Array.isArray(indices.reference) ? indices.reference : [], t('marketReference')),
          indexTable(Array.isArray(indices.sentiment) ? indices.sentiment : [], t('marketSentiment')),
          h('div', { key: 'note', style: { fontSize: 11, color: palette.secondary } }, t('marketIndexNote')),
        ]),
        h('div', {
          key: 'plan',
          style: {
            border: `1px solid ${palette.borderStrong}`,
            borderRadius: 8,
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          },
        }, [
          h('div', { key: 'title', style: { fontSize: 13, fontWeight: 600 } }, t('marketPosition')),
          h('div', { key: 'cap', style: { fontSize: 12, color: palette.secondary } },
            `${t('marketCap')}：${Number.isFinite(plan.cap_pct) ? `${plan.cap_pct}%` : '—'}`),
          h('div', { key: 'add', style: { fontSize: 12, color: palette.secondary } },
            `${t('marketAddTrigger')}：${plan.add_trigger ?? '—'}`),
          h('div', { key: 'cut', style: { fontSize: 12, color: palette.secondary } },
            `${t('marketCutTrigger')}：${plan.cut_trigger ?? '—'}`),
        ]),
        warnings.length > 0 ? h('div', { key: 'warn', style: { display: 'flex', flexDirection: 'column', gap: 3 } }, [
          h('div', { key: 'title', style: { fontSize: 11, color: palette.warn } }, t('marketWarnings')),
          ...warnings.map((line, i) => h('div', { key: `w-${i}`, style: { fontSize: 11, color: palette.secondary } }, line)),
        ]) : null,
        h('div', { key: 'discipline', style: { fontSize: 11, color: palette.secondary, lineHeight: 1.6 } },
          data?.discipline ?? t('marketDiscipline')),
      ])
    }

    /* ----------------------------------------------------------------- page */

    function Page(props) {
      const t = props.t
      const [tab, setTab] = React.useState('market')
      const [target, setTarget] = React.useState(null)
      const [removeTarget, setRemoveTarget] = React.useState(null)
      const [adding, setAdding] = React.useState(null)
      const [manual, setManual] = React.useState(false)
      const [ticket, setTicket] = React.useState(null)
      const [selected, setSelected] = React.useState(null)
      const selectedRef = React.useRef(null)
      const [analysis, setAnalysis] = React.useState({ status: 'idle' })
      const [verdicts, setVerdicts] = React.useState({})
      const [excludeHeld, setExcludeHeld] = React.useState(false)
      const [page, setPage] = React.useState(1)
      const [month, setMonth] = React.useState('')
      const [settings, setSettings] = React.useState(null)
      const scan = useResource(loadScan)
      const positions = useResource(loadPositions)
      const history = useResource(loadHistory)
      const market = useResource(loadMarket)

      // Effective host settings (timeout, auto refresh). Read once on mount; a
      // write returns the same shape, so the select never drifts from the file.
      React.useEffect(() => {
        let cancelled = false
        request('settings', undefined, { method: 'GET' })
          .then((value) => { if (!cancelled) setSettings(value) })
          .catch(() => {})
        return () => { cancelled = true }
      }, [])

      const saveSetting = React.useCallback((patch) => {
        setSettings((previous) => ({ ...(previous ?? {}), ...patch }))
        request('settings', patch)
          .then((value) => setSettings(value))
          .catch(() => {})
      }, [])

      const current = tab === 'recommend' ? scan
        : tab === 'positions' ? positions
          : tab === 'market' ? market : history
      const refresh = React.useCallback(() => {
        if (tab === 'recommend') scan.reload(excludeHeld)
        else if (tab === 'positions') positions.reload()
        else if (tab === 'market') market.reload()
        else history.reload(month)
      }, [tab, excludeHeld, month, scan.reload, positions.reload, history.reload, market.reload])

      const refreshRef = React.useRef(refresh)
      refreshRef.current = refresh

      const toggleHeld = (value) => {
        setExcludeHeld(value)
        setPage(1)
        scan.reload(value)
      }

      // Auto refresh: the interval comes from the host settings, so switching it
      // in the header takes effect on the next tick without a page reload.
      const autoSec = Number(settings?.autoRefreshSec)
      React.useEffect(() => {
        if (!Number.isFinite(autoSec) || autoSec <= 0) return undefined
        const timer = setInterval(() => {
          // A hidden tab keeps the timer but skips the work: nobody is reading
          // the numbers, and a background scan still costs upstream calls.
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          refreshRef.current()
        }, autoSec * 1000)
        return () => clearInterval(timer)
      }, [autoSec])

      // A new scan re-ranks everything: staying on page 3 of the old ranking
      // would show a list that no longer means anything.
      const scanStamp = dataStamp(scan.data)
      React.useEffect(() => {
        setPage(1)
      }, [scanStamp])

      const changeMonth = (value) => {
        setMonth(value)
        history.reload(value)
      }

      // A kept selection must disappear when a fresh scan no longer lists it.
      React.useEffect(() => {
        if (selected === null || tab !== 'recommend' || current.data === null) return
        const rows = Array.isArray(current.data.candidates) ? current.data.candidates : []
        if (rows.length > 0 && !rows.some((row) => row.code === selected)) {
          selectedRef.current = null
          setSelected(null)
        }
      }, [selected, tab, current.data])

      // Entering the positions tab refreshes every quote once, so the prices and
      // P&L you look at are today's, not whatever stock_refresh last wrote.
      const autoRefreshed = React.useRef(false)
      React.useEffect(() => {
        if (tab !== 'positions' || autoRefreshed.current) return undefined
        autoRefreshed.current = true
        let cancelled = false
        request('refresh', {})
          .then(() => { if (!cancelled) positions.reload() })
          .catch(() => {})
        return () => { cancelled = true }
      }, [tab])

      // Every held row carries its own verdict, fetched from the same /analyze
      // endpoint the detail panel uses — a table badge must never be a guess.
      const positionsSignature = Array.isArray(positions.data?.positions)
        ? positions.data.positions.map((row) => `${row.code}@${row.last_price}`).join(',')
        : ''
      React.useEffect(() => {
        if (tab !== 'positions' || positionsSignature === '') {
          if (tab !== 'positions') setVerdicts({})
          return undefined
        }
        const rows = Array.isArray(positions.data?.positions) ? positions.data.positions : []
        let cancelled = false
        Promise.all(rows.map(async (row) => {
          try {
            const value = await request('analyze', { code: row.code })
            return [row.code, { action: value?.verdict?.action ?? null, label: value?.verdict?.label ?? null }]
          } catch (error) {
            return [row.code, { action: null, error: error?.message ?? String(error) }]
          }
        })).then((pairs) => {
          if (cancelled) return
          const next = {}
          for (const [code, value] of pairs) next[code] = value
          setVerdicts(next)
        })
        return () => { cancelled = true }
      }, [tab, positionsSignature])

      const runAnalysis = React.useCallback(async (code) => {
        setAnalysis({ status: 'loading' })
        try {
          const value = await request('analyze', { code })
          setAnalysis({ status: 'ready', data: value })
        } catch (failure) {
          setAnalysis({ status: 'error', error: failure?.message ?? String(failure) })
        }
      }, [])

      // Rows keep the click handler from the render they came from, so the
      // "same row again closes it" decision must read a ref, not stale state.
      const pickCode = (code) => {
        if (selectedRef.current === code) {
          selectedRef.current = null
          setSelected(null)
          setAnalysis({ status: 'idle' })
          return
        }
        selectedRef.current = code
        setSelected(code)
        runAnalysis(code)
      }

      const pickCandidate = pickCode
      const pickPosition = pickCode

      const addPosition = async (price, quantity) => {
        await request('open', {
          code: adding.code,
          name: adding.name,
          price,
          quantity,
        })
        setAdding(null)
        positions.reload()
        scan.reload()
      }

      // Manual add: the search+price dialog's confirm lands here, and writes
      // through the same `open` route as the recommendation row's "+".
      const addManualPosition = async ({ code, name, price, quantity }) => {
        await request('open', { code, name, price, quantity })
        setManual(false)
        positions.reload()
        scan.reload()
      }

      const openTicket = (mode, position) => setTicket({ mode, position })

      const submitTicket = async ({ price, quantity }) => {
        const { mode, position } = ticket
        if (mode === 'add') {
          await request('open', {
            code: position.code,
            name: position.name,
            price,
            quantity,
          })
        } else if (mode === 'reduce') {
          await request('reduce', { code: position.code, price, quantity })
        } else {
          await request('edit', { code: position.code, price, quantity })
        }
        setTicket(null)
        positions.reload()
        scan.reload()
        if (mode === 'reduce') history.reload()
      }

      const closePosition = async (price) => {
        await request('close', { code: target.code, close_price: price })
        setTarget(null)
        setSelected(null)
        setAnalysis({ status: 'idle' })
        positions.reload()
        history.reload()
        scan.reload()
      }

      const removePosition = async () => {
        await request('remove', { code: removeTarget.code })
        setRemoveTarget(null)
        setSelected(null)
        setAnalysis({ status: 'idle' })
        positions.reload()
        scan.reload()
      }

      const tabs = [
        { id: 'market', label: t('tabMarket') },
        { id: 'recommend', label: t('tabRecommend') },
        { id: 'positions', label: t('tabPositions') },
        { id: 'history', label: t('tabHistory') },
      ]

      const busy = current.status === 'refreshing'

      const content = () => {
        const failedTitle = tab === 'recommend'
          ? t('scanFailed')
          : tab === 'positions'
            ? t('positionsFailed')
            : tab === 'market' ? t('marketFailed') : t('historyFailed')
        if (current.status === 'error') {
          return h(Notice, {
            t,
            title: failedTitle,
            body: current.error ?? '',
            action: { label: t('retry'), onClick: current.reload },
          })
        }
        if (current.data === null) {
          return h(Notice, { t, title: t('loading'), body: '' })
        }
        if (tab === 'recommend') {
          const empty = current.data.unconfigured !== true && (current.data.candidates ?? []).length === 0
          if (empty) return h(Notice, { t, title: t('emptyScan'), body: '' })
          const rows = Array.isArray(current.data.candidates) ? current.data.candidates : []
          return h('div', {
            key: 'recommend-layout',
            style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, gap: 12 },
          }, [
            h(RecommendTable, {
              key: 'table',
              t,
              data: current.data,
              picked: selected,
              onPick: pickCandidate,
              onAdd: (row) => setAdding(row),
              page,
              onPage: setPage,
            }),
            h(AnalysisPanel, {
              key: 'analysis',
              t,
              code: selected,
              state: analysis,
              onRetry: () => (selected ? runAnalysis(selected) : undefined),
              onClose: () => {
                setSelected(null)
                setAnalysis({ status: 'idle' })
              },
            }),
          ])
        }
        if (tab === 'market') {
          return h(MarketPanel, { key: 'market', t, data: current.data })
        }
        if (tab === 'positions') {
          if ((current.data.positions ?? []).length === 0) {
            return h(Notice, {
              t,
              title: t('emptyPositions'),
              body: '',
              action: { label: t('manualAdd'), onClick: () => setManual(true) },
            })
          }
          return h('div', {
            key: 'positions-layout',
            style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, gap: 12 },
          }, [
            h('div', { key: 'table', style: { flex: '0 0 auto', overflow: 'auto' } },
              h(PositionsTable, {
                t,
                data: current.data,
                onClose: setTarget,
                onRemove: setRemoveTarget,
                onAdd: (row) => openTicket('add', row),
                onReduce: (row) => openTicket('reduce', row),
                onEdit: (row) => openTicket('edit', row),
                picked: selected,
                onPick: pickPosition,
                verdicts,
              })),
            h(AnalysisPanel, {
              key: 'analysis',
              t,
              code: selected,
              state: analysis,
              onRetry: () => (selected ? runAnalysis(selected) : undefined),
              onClose: () => {
                setSelected(null)
                setAnalysis({ status: 'idle' })
              },
            }),
          ])
        }
        if ((current.data.closed ?? []).length === 0) {
          return h(Notice, { t, title: t('emptyHistory'), body: '' })
        }
        return h(HistoryTable, { t, data: current.data, month, onMonthChange: changeMonth })
      }

      return h('div', {
        style: {
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          padding: '16px 20px',
          gap: 12,
          color: palette.label,
        },
      }, [
        h('header', {
          key: 'header',
          style: { display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, flexWrap: 'wrap' },
        }, [
          h('span', { key: 'title', style: { fontSize: 16, fontWeight: 600 } }, t('nav')),
          h('div', {
            key: 'right',
            style: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 },
          }, [
            h('div', {
              key: 'tabs',
              style: {
                display: 'flex',
                gap: 2,
                padding: 2,
                borderRadius: 8,
                background: palette.layer,
                border: `1px solid ${palette.border}`,
              },
            }, tabs.map((item) => h('button', {
              key: item.id,
              type: 'button',
              onClick: () => {
                setTab(item.id)
                setSelected(null)
                setAnalysis({ status: 'idle' })
              },
              style: {
                border: 'none',
                borderRadius: 6,
                padding: '4px 12px',
                fontSize: 12,
                cursor: 'pointer',
                background: tab === item.id ? palette.bgActive : 'transparent',
                color: tab === item.id ? palette.label : palette.secondary,
                fontWeight: tab === item.id ? 600 : 400,
              },
            }, item.label))),
            h('button', {
              key: 'refresh',
              type: 'button',
              onClick: refresh,
              disabled: busy,
              title: t('refresh'),
              style: { ...buttonStyle('ghost'), opacity: busy ? 0.6 : 1 },
            }, busy ? t('refreshing') : t('refresh')),
            tab === 'recommend' ? heldToggle(t, excludeHeld, toggleHeld) : null,
            tab === 'positions' ? h('button', {
              key: 'manual-add',
              type: 'button',
              onClick: () => setManual(true),
              style: buttonStyle('primary'),
            }, t('manualAdd')) : null,
            h('label', {
              key: 'timeout',
              title: t('timeoutLabel'),
              style: { display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: palette.secondary, whiteSpace: 'nowrap' },
            }, [
              t('timeoutLabel'),
              h('select', {
                key: 'timeout-select',
                value: String(settings?.timeoutMs ?? 10000),
                onChange: (event) => saveSetting({ timeoutMs: Number(event?.target?.value) }),
                style: selectStyle(),
              }, [5000, 8000, 10000, 15000, 20000, 30000].map((value) => h('option', {
                key: String(value),
                value: String(value),
              }, `${value / 1000}${t('secondUnit')}`))),
            ]),
            h('label', {
              key: 'auto',
              title: t('autoLabel'),
              style: { display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: palette.secondary, whiteSpace: 'nowrap' },
            }, [
              t('autoLabel'),
              h('select', {
                key: 'auto-select',
                value: String(settings?.autoRefreshSec ?? 10),
                onChange: (event) => saveSetting({ autoRefreshSec: Number(event?.target?.value) }),
                style: selectStyle(),
              }, [0, 10, 30, 60, 120, 300].map((value) => h('option', {
                key: String(value),
                value: String(value),
              }, value === 0 ? t('autoOff') : `${value}${t('secondUnit')}`))),
            ]),
            h('span', {
              key: 'stamp',
              style: { fontSize: 12, color: palette.secondary, whiteSpace: 'nowrap' },
            }, current.at ? `${t('updatedAt')} ${timeText(current.at)}` : ''),
          ]),
        ]),
        h('div', {
          key: 'body',
          style: { flex: 1, minHeight: 0, overflow: 'auto' },
        }, content()),
        adding ? h(AddDialog, {
          key: 'add-dialog',
          t,
          row: adding,
          onCancel: () => setAdding(null),
          onConfirm: addPosition,
        }) : null,
        manual ? h(ManualAddDialog, {
          key: 'manual-add-dialog',
          t,
          onCancel: () => setManual(false),
          onConfirm: addManualPosition,
        }) : null,
        ticket ? h(ShareDialog, {
          // Keyed by mode and code: switching from 减仓 to 编辑 must mount a new
          // dialog, otherwise React reuses the instance and keeps the old inputs.
          key: `share-dialog-${ticket.mode}-${ticket.position.code}`,
          t,
          mode: ticket.mode,
          position: ticket.position,
          onCancel: () => setTicket(null),
          onConfirm: submitTicket,
        }) : null,
        target ? h(CloseDialog, {
          key: 'dialog',
          t,
          target,
          onCancel: () => setTarget(null),
          onConfirm: closePosition,
        }) : null,
        removeTarget ? h(RemoveDialog, {
          key: 'remove-dialog',
          t,
          target: removeTarget,
          onCancel: () => setRemoveTarget(null),
          onConfirm: removePosition,
        }) : null,
      ])
    }

    function PanelIcon(props) {
      const size = typeof props.size === 'number' && props.size > 0 ? props.size : 18
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        style: { display: 'block', opacity: props.active === false ? 0.7 : 1 },
      }, [
        h('path', { key: 'axis', d: 'M4 20V4' }),
        h('path', { key: 'base', d: 'M4 20h16' }),
        h('path', { key: 'line', d: 'M7 15.5l4-4.5 3 2.5 5-6' }),
        h('circle', { key: 'dot', cx: 19, cy: 7.5, r: 1.4, fill: 'currentColor', stroke: 'none' }),
      ])
    }

    const Boundary = typeof React.Component === 'function'
      ? class extends React.Component {
        constructor(props) {
          super(props)
          this.state = { error: null }
        }

        static getDerivedStateFromError(error) {
          return { error }
        }

        render() {
          if (this.state.error) {
            return h('div', {
              style: { padding: '20px 24px', color: palette.up, fontSize: 13 },
            }, `页面渲染失败: ${this.state.error?.message ?? String(this.state.error)}`)
          }
          return this.props.children
        }
      }
      : null

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = createTranslate(ctx.locale)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), `${NS}: locale`)
        const Panel = () => (Boundary === null ? h(Page, { t }) : h(Boundary, null, h(Page, { t })))
        const Icon = (props) => h(PanelIcon, { size: props.size, active: props.active })
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: NS,
          order: 5,
          label: () => t('nav'),
          locale: NS,
        }, Icon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: NS,
          locale: NS,
        }, Panel))
      },
    }
  },
})
