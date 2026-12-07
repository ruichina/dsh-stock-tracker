/**
 * Market-wide read: the indices, the tape, the breadth and the overnight
 * backdrop, assembled into the five verdicts the page shows top to bottom.
 *
 * Everything that decides a label is a pure function exported below, so the
 * numbers behind "弱势调整" can be tested without a network. The fetchers are
 * kept separate and each one fails on its own: a dead source downgrades the
 * dimension to 数据存疑 instead of inventing a value.
 */

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
const NEWS_KEYWORDS = /政策|央行|降准|降息|利率|证监会|财政部|国务院|发改委|货币政策|财政|美联储|关税|外资|流动性|印花税|IPO|再融资|监管|经济工作会议|PMI|CPI|社融/
const GOOD_WORDS = /降准|降息|减税|降费|增持|回购|放宽|支持|刺激|提振|松绑|呵护|稳增长|利好/
const BAD_WORDS = /加息|收紧|处罚|立案|减持|关税|退市|暂停|上调|风险警示|违规|约谈/
const REGIME_LABELS = ['强势上攻', '震荡偏强', '震荡偏弱', '弱势调整', '恐慌杀跌']
const DEFAULT_TIMEOUT_MS = 10000

/** Symbols the market page treats as its own core, in display order. */
export const CORE_INDICES = [
  { code: '000001', secid: '1.000001', symbol: 'sh000001', name: '上证指数', role: 'core' },
  { code: '000300', secid: '1.000300', symbol: 'sh000300', name: '沪深300', role: 'core' },
  { code: '000852', secid: '1.000852', symbol: 'sh000852', name: '中证1000', role: 'core' },
  { code: '399001', secid: '0.399001', symbol: 'sz399001', name: '深证成指', role: 'reference' },
  { code: '399006', secid: '0.399006', symbol: 'sz399006', name: '创业板指', role: 'sentiment' },
  { code: '000688', secid: '1.000688', symbol: 'sh000688', name: '科创50', role: 'sentiment' },
]

/** Overseas tape, in the order the page prints it. */
export const GLOBAL_ORDER = ['DJIA', 'NDX', 'SPX', 'HSI']
export const GLOBAL_NAMES = { DJIA: '道琼斯', NDX: '纳斯达克', SPX: '标普500', HSI: '恒生指数' }

const round = (value, digits = 2) => {
  if (!Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}
const pct = (value, digits = 2) => (Number.isFinite(value) ? `${value > 0 ? '+' : ''}${round(value, digits)}%` : '—')
const mean = (values) => {
  const list = values.filter((value) => Number.isFinite(value))
  return list.length === 0 ? Number.NaN : list.reduce((sum, value) => sum + value, 0) / list.length
}

/** Simple moving average of the last `size` closes; NaN when too short. */
export function movingAverage(closes, size) {
  if (!Array.isArray(closes) || closes.length < size) return Number.NaN
  const window = closes.slice(-size).filter((value) => Number.isFinite(value))
  if (window.length < size) return Number.NaN
  return window.reduce((sum, value) => sum + value, 0) / size
}

/** 多头排列 / 空头排列 / 缠绕, from MA5..MA60. */
export function alignmentOf({ ma5, ma10, ma20, ma60 }) {
  const values = [ma5, ma10, ma20, ma60]
  if (values.some((value) => !Number.isFinite(value))) return '数据不足'
  if (ma5 > ma10 && ma10 > ma20 && ma20 > ma60) return '多头排列'
  if (ma5 < ma10 && ma10 < ma20 && ma20 < ma60) return '空头排列'
  return '均线缠绕'
}

/** 60-trading-day high/low and the distance from the latest close. */
export function stageOf(klines, days = 60) {
  const bars = (Array.isArray(klines) ? klines : []).slice(-days)
  const highs = bars.map((bar) => Number(bar?.high)).filter((value) => Number.isFinite(value))
  const lows = bars.map((bar) => Number(bar?.low)).filter((value) => Number.isFinite(value))
  const last = bars.length > 0 ? Number(bars[bars.length - 1].close) : Number.NaN
  const high = highs.length > 0 ? Math.max(...highs) : Number.NaN
  const low = lows.length > 0 ? Math.min(...lows) : Number.NaN
  return {
    days: bars.length,
    high: round(high),
    low: round(low),
    from_high_pct: Number.isFinite(high) && high > 0 ? round(((last - high) / high) * 100) : null,
    from_low_pct: Number.isFinite(low) && low > 0 ? round(((last - low) / low) * 100) : null,
  }
}

/** One index row: quote + MAs + stage position, all pre-computed. */
export function analyzeIndex({ quote = null, klines = [] } = {}) {
  const closes = klines.map((bar) => Number(bar?.close)).filter((value) => Number.isFinite(value))
  const price = Number.isFinite(Number(quote?.price)) ? Number(quote.price) : closes[closes.length - 1]
  const ma5 = movingAverage(closes, 5)
  const ma10 = movingAverage(closes, 10)
  const ma20 = movingAverage(closes, 20)
  const ma60 = movingAverage(closes, 60)
  const above = {
    ma5: Number.isFinite(ma5) && price > ma5,
    ma10: Number.isFinite(ma10) && price > ma10,
    ma20: Number.isFinite(ma20) && price > ma20,
    ma60: Number.isFinite(ma60) && price > ma60,
  }
  const stage = stageOf(klines)
  return {
    code: quote?.code ?? null,
    name: quote?.name ?? null,
    role: quote?.role ?? null,
    price: round(price),
    change_pct: Number.isFinite(Number(quote?.changePct)) ? round(Number(quote.changePct)) : null,
    amount: Number.isFinite(Number(quote?.amount)) ? round(Number(quote.amount), 0) : null,
    prev_amount: Number.isFinite(Number(klines[klines.length - 2]?.amount))
      ? round(Number(klines[klines.length - 2].amount), 0)
      : null,
    ma5: round(ma5),
    ma10: round(ma10),
    ma20: round(ma20),
    ma60: round(ma60),
    above,
    above_count: Object.values(above).filter(Boolean).length,
    alignment: alignmentOf({ ma5, ma10, ma20, ma60 }),
    stage,
    done: klines.length,
  }
}

/** 放量 / 缩量 / 持平 against the previous session. */
export function turnoverVerdict({ total, prev } = {}) {
  if (!Number.isFinite(Number(total)) || !Number.isFinite(Number(prev)) || Number(prev) <= 0) {
    return { label: '数据存疑', change_pct: null, total: null, prev: null, quality: 'missing' }
  }
  const change = ((Number(total) - Number(prev)) / Number(prev)) * 100
  const label = change >= 8 ? '明显放量' : change >= 3 ? '小幅放量' : change <= -8 ? '明显缩量' : change <= -3 ? '小幅缩量' : '基本持平'
  return { label, change_pct: round(change), total: round(Number(total), 0), prev: round(Number(prev), 0), quality: 'ok' }
}

/** Breadth: gainers/losers, limit boards, broken boards, tallest streak. */
export function breadthVerdict({
  up = null, down = null, flat = null,
  limitUp = null, limitDown = null, broken = null, lianban = null,
} = {}) {
  const hasCounts = Number.isFinite(up) && Number.isFinite(down) && (up + down) > 0
  const ratio = hasCounts ? up / (up + down) : Number.NaN
  const sealed = Number.isFinite(limitUp) ? limitUp : null
  const brokenRate = Number.isFinite(sealed) && Number.isFinite(broken) && (sealed + broken) > 0
    ? (broken / (sealed + broken)) * 100
    : null
  let label = '数据存疑'
  if (Number.isFinite(ratio)) {
    if (ratio >= 0.65) label = '普涨'
    else if (ratio >= 0.5) label = '涨多跌少'
    else if (ratio >= 0.35) label = '跌多涨少'
    else label = '普跌'
  }
  return {
    up: Number.isFinite(up) ? up : null,
    down: Number.isFinite(down) ? down : null,
    flat: Number.isFinite(flat) ? flat : null,
    ratio: round(ratio, 2),
    limit_up: sealed,
    limit_down: Number.isFinite(limitDown) ? limitDown : null,
    broken: Number.isFinite(broken) ? broken : null,
    broken_rate_pct: round(brokenRate),
    lianban_height: Number.isFinite(lianban) ? lianban : null,
    label,
    quality: Number.isFinite(ratio) ? (Number.isFinite(sealed) ? 'ok' : 'partial') : 'missing',
  }
}

/** Overnight tape: an average for the US legs plus Hang Seng. */
export function globalVerdict(items = []) {
  const byCode = new Map((Array.isArray(items) ? items : []).map((item) => [String(item?.code ?? ''), item]))
  const rows = GLOBAL_ORDER.map((code) => {
    const item = byCode.get(code)
    return {
      code,
      name: item?.name ?? GLOBAL_NAMES[code] ?? code,
      price: Number.isFinite(Number(item?.price)) ? round(Number(item.price)) : null,
      change_pct: Number.isFinite(Number(item?.changePct)) ? round(Number(item.changePct)) : null,
    }
  })
  const us = rows.filter((row) => row.code !== 'HSI').map((row) => row.change_pct).filter(Number.isFinite)
  const hsi = rows.find((row) => row.code === 'HSI')?.change_pct
  const usAvg = mean(us)
  const present = rows.filter((row) => row.change_pct !== null).length
  const parts = []
  if (Number.isFinite(usAvg)) parts.push(`美股均 ${pct(usAvg)}`)
  if (Number.isFinite(hsi)) parts.push(`恒生 ${pct(hsi)}`)
  const label = !Number.isFinite(usAvg) && !Number.isFinite(hsi)
    ? '数据存疑'
    : (Number.isFinite(usAvg) && usAvg > 0) && (Number.isFinite(hsi) ? hsi > 0 : true)
      ? '情绪偏暖'
      : (Number.isFinite(usAvg) && usAvg < 0) && (Number.isFinite(hsi) ? hsi < 0 : true)
        ? '情绪偏冷'
        : '方向不一'
  return {
    rows,
    us_avg_pct: round(usAvg),
    hsi_pct: Number.isFinite(hsi) ? round(hsi) : null,
    label,
    evidence: parts.join('，'),
    quality: present === rows.length ? 'ok' : present > 0 ? 'partial' : 'missing',
  }
}

/**
 * The single line the report opens with.
 *
 * Trend points come from the three core indices (above MA20 / above MA60 /
 * bullish alignment), breadth and volume/price agreement add or subtract, the
 * overnight tape shifts it slightly, and a stampede of limit-downs overrides
 * everything.
 */
export function classifyRegime({ indices = [], turnover = null, breadth = null, global = null } = {}) {
  const core = (Array.isArray(indices) ? indices : []).filter((row) => row?.role === 'core' && row.done >= 60)
  const basis = []
  let trendPoints = 0
  for (const row of core) {
    let points = 0
    if (row.above?.ma20) points += 0.5
    if (row.above?.ma60) points += 0.5
    if (row.alignment === '多头排列') points += 0.5
    trendPoints += points
    basis.push(`${row.name} ${row.above_count}/4 条均线之上（MA20 ${row.above?.ma20 ? '上方' : '下方'}、MA60 ${row.above?.ma60 ? '上方' : '下方'}），${row.alignment}`)
  }
  const trendAvg = core.length > 0 ? trendPoints / core.length : Number.NaN

  let breadthPoints = 0
  if (breadth !== null && Number.isFinite(breadth?.ratio)) {
    breadthPoints = breadth.ratio >= 0.6 ? 1.5 : breadth.ratio >= 0.5 ? 1 : breadth.ratio >= 0.35 ? 0.5 : 0
    if (Number.isFinite(breadth.limit_up) && Number.isFinite(breadth.limit_down) && breadth.limit_up > breadth.limit_down) breadthPoints += 0.5
    if (Number.isFinite(breadth.limit_down) && breadth.limit_down >= 40) breadthPoints -= 1
    basis.push(`两市 ${breadth.up} 涨 / ${breadth.down} 跌（涨跌比 ${breadth.ratio}），涨停 ${breadth.limit_up ?? '—'} / 跌停 ${breadth.limit_down ?? '—'}`)
  }

  let volumePoints = 0
  const mainChange = Number.isFinite(core[0]?.change_pct) ? core[0].change_pct : Number.NaN
  if (turnover !== null && Number.isFinite(turnover?.change_pct) && Number.isFinite(mainChange)) {
    if (turnover.change_pct >= 3) volumePoints = mainChange > 0 ? 0.5 : -0.5
    else if (turnover.change_pct <= -3) volumePoints = mainChange > 0 ? -0.5 : 0
    basis.push(`两市成交 ${(turnover.total / 1e8).toFixed(0)} 亿，${turnover.label} ${pct(turnover.change_pct)}，指数 ${pct(mainChange)}`)
  }

  let globalPoints = 0
  if (global !== null && Number.isFinite(global?.us_avg_pct)) {
    globalPoints = global.us_avg_pct > 0.5 ? 0.5 : global.us_avg_pct < -0.5 ? -0.5 : 0
    basis.push(`外盘 ${global.evidence || '—'}`)
  }

  const score = (Number.isFinite(trendAvg) ? trendAvg * 2 : 0) + breadthPoints + volumePoints + globalPoints

  let label
  if (score >= 5.5) label = '强势上攻'
  else if (score >= 3.5) label = '震荡偏强'
  else if (score >= 2) label = '震荡偏弱'
  else if (score >= 0.5) label = '弱势调整'
  else label = '恐慌杀跌'

  const panic = (Number.isFinite(breadth?.limit_down) && breadth.limit_down >= 50)
    && (Number.isFinite(core.find((row) => row.name === '中证1000')?.change_pct)
      ? core.find((row) => row.name === '中证1000').change_pct <= -3.5
      : false)
  if (panic && label !== '强势上攻') label = '恐慌杀跌'

  return {
    label,
    score: round(score),
    basis,
    components: {
      trend: round(trendAvg),
      breadth: round(breadthPoints),
      volume: round(volumePoints),
      global: round(globalPoints),
    },
    labels: REGIME_LABELS,
  }
}

/** Total exposure ceiling and the two triggers that change it. */
export function positionPlan(label, { breadth = null, turnover = null } = {}) {
  const plans = {
    强势上攻: { cap: 80, add: '指数回踩 MA10 不破且涨停数大于跌停数时加仓', cut: '指数跌破 MA20，或跌停家数超过 50 家' },
    震荡偏强: { cap: 60, add: '上证站回 MA20 上方且两市成交较前日放量 5% 以上', cut: '指数跌破 MA20 且成交缩量，或跌停家数超过 40 家' },
    震荡偏弱: { cap: 40, add: '等指数在 MA60 附近止跌、涨跌家数比回到 0.5 以上再加', cut: '指数跌破 MA60，或连续两日跌多涨少' },
    弱势调整: { cap: 25, add: '暂不加仓，等跌停家数回落到 20 家以内、指数重新站上 MA5', cut: '指数再跌破前低，或两市跌停家数继续放大' },
    恐慌杀跌: { cap: 10, add: '不主动加仓，只保留观察；等放量长下影或跌停家数明显回落再谈', cut: '已有仓位优先减到下限，避免在跌停潮里补仓' },
  }
  const plan = plans[label] ?? plans['震荡偏弱']
  const notes = []
  if (turnover !== null && turnover.quality !== 'ok') notes.push('成交额数据不完整，量能判断仅供参考')
  return {
    cap_pct: plan.cap,
    add_trigger: plan.add,
    cut_trigger: plan.cut,
    notes: notes.filter(Boolean),
  }
}

/** 利好 / 利空 / 中性 for one headline. */
export function newsTone(title = '') {
  const text = String(title)
  if (GOOD_WORDS.test(text) && !BAD_WORDS.test(text)) return '利好'
  if (BAD_WORDS.test(text) && !GOOD_WORDS.test(text)) return '利空'
  return '中性'
}

/** Keep the policy-shaped headlines out of a generic fast-news feed. */
export function pickPolicyNews(items = [], { now = Date.now(), days = 14, limit = 8 } = {}) {
  const since = now - days * 24 * 3600 * 1000
  const kept = []
  for (const item of Array.isArray(items) ? items : []) {
    const title = String(item?.title ?? item?.summary ?? '').trim()
    if (title === '' || !NEWS_KEYWORDS.test(title)) continue
    const at = Number(item?.time ?? 0)
    if (Number.isFinite(at) && at > 0 && at < since) continue
    kept.push({
      title: title.length > 90 ? `${title.slice(0, 90)}…` : title,
      time: Number.isFinite(at) && at > 0 ? new Date(at).toISOString() : null,
      tone: newsTone(title),
      source: String(item?.source ?? '东方财富快讯'),
    })
    if (kept.length >= limit) break
  }
  return kept
}

/** 趋势维度：把三条核心指数的位置说清楚。 */
export function trendVerdict(indices = []) {
  const core = (Array.isArray(indices) ? indices : []).filter((row) => row?.role === 'core')
  if (core.length === 0) return { label: '数据存疑', evidence: ['核心指数行情缺失'], quality: 'missing' }
  const evidence = core.map((row) => {
    const bits = []
    bits.push(`${row.name} ${row.price ?? '—'}（${pct(row.change_pct)}）`)
    bits.push(`MA5/10/20/60 ${[row.ma5, row.ma10, row.ma20, row.ma60].map((v) => (Number.isFinite(v) ? v : '—')).join('/')}`)
    bits.push(`站上 ${row.above_count}/4 条均线，${row.alignment}`)
    if (Number.isFinite(row.stage?.from_high_pct)) {
      bits.push(`距 60 日高点 ${pct(row.stage.from_high_pct)}、低点 ${pct(row.stage.from_low_pct)}`)
    }
    return bits.join('，')
  })
  const aboveCount = mean(core.map((row) => row.above_count))
  const label = !Number.isFinite(aboveCount)
    ? '数据存疑'
    : aboveCount >= 3 ? '偏强' : aboveCount >= 2 ? '中性' : '偏弱'
  return { label, evidence, quality: core.every((row) => row.done >= 60) ? 'ok' : 'partial' }
}

/** 与 index.js 的 tool 描述共用同一份说明，避免两处口径不一致。 */
export const MARKET_DOC = {
  core: '核心指数：上证指数、沪深300、中证1000',
  reference: '深证成指作为参考',
  sentiment: '创业板指、科创50 仅作情绪参考，不展开个股推荐',
}

/* ------------------------------------------------------------- fetchers */

async function requestJson(url, { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(url, {
    headers: { 'user-agent': USER_AGENT, referer: 'https://quote.eastmoney.com/' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

/** Price/pct/amount only, shaped like the Eastmoney rows so callers stay identical. */
function indexRow(meta, quote) {
  return {
    code: meta.code,
    name: meta.name,
    role: meta.role,
    price: Number(quote?.price),
    changePct: Number(quote?.changePct),
    amount: Number(quote?.amount),
    up: Number(quote?.up),
    down: Number(quote?.down),
    flat: Number(quote?.flat),
  };
}

async function fetchIndexQuotesEastmoney(deps) {
  const secids = CORE_INDICES.map((item) => item.secid).join(',');
  const payload = await requestJson(
    `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=${secids}&fields=f2,f3,f4,f6,f12,f14,f104,f105,f106`,
    deps,
  );
  const diff = payload?.data?.diff;
  if (!Array.isArray(diff) || diff.length === 0) throw new Error('指数行情返回格式异常');
  const byCode = new Map(diff.map((row) => [String(row.f12 ?? ''), row]));
  const rows = CORE_INDICES.map((meta) => {
    const row = byCode.get(meta.code);
    return indexRow(meta, {
      price: Number(row?.f2),
      changePct: Number(row?.f3),
      amount: Number(row?.f6),
      up: Number(row?.f104),
      down: Number(row?.f105),
      flat: Number(row?.f106),
    });
  }).filter((row) => Number.isFinite(row.price));
  if (rows.length === 0) throw new Error('指数行情返回格式异常');
  return rows;
}

/** Tencent carries price (3), pct (32) and turnover in 万元 (37); no breadth counts. */
async function fetchIndexQuotesTencent(deps) {
  const symbols = CORE_INDICES.map((item) => item.symbol).join(',');
  const timeoutMs = Number.isFinite(deps?.timeoutMs) ? deps.timeoutMs : DEFAULT_TIMEOUT_MS;
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const response = await fetchImpl(`https://qt.gtimg.cn/q=${symbols}`, {
    headers: { 'user-agent': USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  let text;
  try {
    text = new TextDecoder('gbk').decode(buffer);
  } catch {
    text = buffer.toString('utf8');
  }
  const rows = new Map();
  for (const line of text.split('\n')) {
    const match = /^v_(\w+)="(.*)";?\s*$/.exec(line.trim());
    if (match === null) continue;
    const fields = match[2].split('~');
    if (fields.length >= 38) rows.set(match[1], fields);
  }
  const list = CORE_INDICES.map((meta) => {
    const fields = rows.get(meta.symbol);
    if (fields === undefined) return null;
    return indexRow(meta, {
      price: Number(fields[3]),
      changePct: Number(fields[32]),
      amount: Number(fields[37]) * 1e4,
    });
  }).filter((row) => row !== null && Number.isFinite(row.price));
  if (list.length === 0) throw new Error('腾讯指数行情返回格式异常');
  return list;
}

/** Sina `s_` short form: name, price, change, pct, volume(手), amount(万元). */
async function fetchIndexQuotesSina(deps) {
  const symbols = CORE_INDICES.map((item) => `s_${item.symbol}`).join(',');
  const timeoutMs = Number.isFinite(deps?.timeoutMs) ? deps.timeoutMs : DEFAULT_TIMEOUT_MS;
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const response = await fetchImpl(`https://hq.sinajs.cn/list=${symbols}`, {
    headers: { 'user-agent': USER_AGENT, referer: 'https://finance.sina.com.cn/' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  let text;
  try {
    text = new TextDecoder('gbk').decode(buffer);
  } catch {
    text = buffer.toString('utf8');
  }
  const rows = new Map();
  for (const line of text.split('\n')) {
    const match = /^var hq_str_(s_\w+)="(.*)";?\s*$/.exec(line.trim());
    if (match === null) continue;
    const fields = match[2].split(',');
    if (fields.length >= 6 && fields[0] !== '') rows.set(match[1].slice(2), fields);
  }
  const list = CORE_INDICES.map((meta) => {
    const fields = rows.get(meta.symbol);
    if (fields === undefined) return null;
    return indexRow(meta, {
      price: Number(fields[1]),
      changePct: Number(fields[3]),
      amount: Number(fields[5]) * 1e4,
    });
  }).filter((row) => row !== null && Number.isFinite(row.price));
  if (list.length === 0) throw new Error('新浪指数行情返回格式异常');
  return list;
}

/** Live quotes for every index the page prints: Eastmoney → Tencent → Sina. */
export async function fetchIndexQuotes(deps = {}) {
  const attempts = [
    { label: '东方财富', load: () => fetchIndexQuotesEastmoney(deps) },
    { label: '腾讯', load: () => fetchIndexQuotesTencent(deps) },
    { label: '新浪', load: () => fetchIndexQuotesSina(deps) },
  ];
  const failures = [];
  for (const attempt of attempts) {
    try {
      const rows = await attempt.load();
      if (rows.length > 0) return rows;
      failures.push(`${attempt.label}：返回空行`);
    } catch (error) {
      failures.push(`${attempt.label}：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`指数行情三个接口都不可用（${failures.join(' / ')}）`);
}

/** Daily klines: Sina first (index symbols work verbatim), Eastmoney second. */
export async function fetchIndexKlines(meta, deps = {}) {
  const limit = Number.isFinite(deps?.bars) ? deps.bars : 80
  const attempts = [
    {
      label: '新浪',
      load: async () => {
        const body = await requestJson(
          `https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${meta.symbol}&scale=240&ma=no&datalen=${limit}`,
          deps,
        )
        if (!Array.isArray(body) || body.length === 0) throw new Error('新浪返回了空日线')
        return body.map((row) => ({
          date: String(row?.day ?? '').slice(0, 10),
          close: Number(row?.close),
          high: Number(row?.high),
          low: Number(row?.low),
          amount: Number.NaN,
        })).filter((bar) => Number.isFinite(bar.close))
      },
    },
    {
      label: '东方财富',
      load: async () => {
        const body = await requestJson(
          `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${meta.secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=1&end=20500101&lmt=${limit}`,
          deps,
        )
        const rows = body?.data?.klines
        if (!Array.isArray(rows) || rows.length === 0) throw new Error('东方财富返回了空日线')
        return rows.map((line) => {
          const [date, , close, high, low, , amount] = String(line).split(',')
          return { date, close: Number(close), high: Number(high), low: Number(low), amount: Number(amount) }
        }).filter((bar) => Number.isFinite(bar.close))
      },
    },
  ]
  const failures = []
  for (const attempt of attempts) {
    try {
      const klines = await attempt.load()
      if (klines.length === 0) throw new Error('返回了空日线')
      return { klines, source: attempt.label, note: failures.length > 0 ? failures.join('；') : null }
    } catch (error) {
      failures.push(`${attempt.label}：${error instanceof Error ? error.message : String(error)}`)
    }
  }
  throw new Error(`指数 ${meta.name} 日线获取失败（${failures.join('；')}）`)
}

/** Last few daily turnover numbers from Eastmoney (Sina bars carry no amount). */
export async function fetchIndexAmounts(meta, deps = {}, bars = 4) {
  const body = await requestJson(
    `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${meta.secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=1&end=20500101&lmt=${bars}`,
    deps,
  )
  const rows = body?.data?.klines
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('东方财富返回了空日线')
  return rows.map((line) => {
    const [date, , close, , , , amount] = String(line).split(',')
    return { date, close: Number(close), amount: Number(amount) }
  }).filter((bar) => Number.isFinite(bar.amount))
}

/** 涨停池 / 炸板池 / 跌停池 counts for one trading date. */
export async function fetchBreadth(deps = {}) {
  const date = typeof deps?.date === 'string' ? deps.date : compactDate(deps?.now ?? Date.now())
  const base = 'https://push2ex.eastmoney.com'
  const token = 'ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&sort=fbt%3Aasc'
  const [zt, zb, dt] = await Promise.all([
    requestJson(`${base}/getTopicZTPool?${token}&pagesize=300&date=${date}`, deps),
    requestJson(`${base}/getTopicZBPool?${token}&pagesize=300&date=${date}`, deps),
    requestJson(`${base}/getTopicDTPool?${token}&pagesize=300&date=${date}`, deps),
  ])
  const ztData = zt?.data ?? null
  const ztPool = Array.isArray(ztData?.pool) ? ztData.pool : []
  const lianban = ztPool.reduce((max, row) => {
    const value = Number(row?.lbc)
    return Number.isFinite(value) ? Math.max(max, value) : max
  }, 0)
  return {
    date: typeof ztData?.qdate === 'number' ? String(ztData.qdate) : date,
    limitUp: Number(ztData?.tc) >= 0 ? Number(ztData.tc) : null,
    limitDown: Number(dt?.data?.tc) >= 0 ? Number(dt.data.tc) : null,
    broken: Number(zb?.data?.tc) >= 0 ? Number(zb.data.tc) : null,
    lianban,
  }
}

/** Northbound flow: Eastmoney stopped publishing intraday numbers in 2024. */
export async function fetchNorthbound(deps = {}) {
  const payload = await requestJson(
    'https://push2.eastmoney.com/api/qt/kamt/get?fields1=f1,f2,f3,f4&fields2=f51,f52,f53,f54,f55,f56',
    deps,
  )
  const hk2sh = payload?.data?.hk2sh
  const hk2sz = payload?.data?.hk2sz
  const amount = Number(hk2sh?.dayNetAmtIn) + Number(hk2sz?.dayNetAmtIn)
  if (!Number.isFinite(amount) || amount === 0) {
    return { available: false, date: hk2sh?.date2 ?? null, note: '北向资金日度净额自 2024-08 起停止披露，此处不再给出数字' }
  }
  return { available: true, date: hk2sh?.date2 ?? null, net_amount: round(amount, 0), note: null }
}

/** A handful of policy-shaped headlines from the Eastmoney fast-news feed. */
export async function fetchPolicyNews(deps = {}) {
  const payload = await requestJson(
    'https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=60&req_trace=1',
    deps,
  )
  const list = payload?.data?.fastNewsList
  if (!Array.isArray(list)) throw new Error('快讯返回格式异常')
  return list.map((item) => ({
    title: String(item?.title ?? item?.summary ?? ''),
    time: parseLocalTime(item?.showTime),
    source: '东方财富快讯',
  }))
}

/** Eastmoney prints `showTime` as "2026-12-06 13:22:13" in China Standard Time. */
export function parseLocalTime(value) {
  if (typeof value !== 'string' || value.trim() === '') return Number.NaN
  const at = Date.parse(value.trim().replace(' ', 'T') + '+08:00')
  return Number.isFinite(at) ? at : Number.NaN
}

function compactDate(now) {
  const date = new Date(now)
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
}

/* ------------------------------------------------------------- assembly */

/**
 * Everything the market page needs, assembled with one rule: a source that
 * fails leaves a warning and a 数据存疑 marker, never a made-up number.
 */
export async function marketSnapshot(options = {}) {
  const deps = { fetchImpl: options.fetchImpl ?? fetch, timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS }
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const warnings = []

  const quotes = await fetchIndexQuotes(deps).catch((error) => {
    warnings.push(`指数行情：${error instanceof Error ? error.message : String(error)}`)
    return null
  })

  const klineResults = await Promise.allSettled(CORE_INDICES.map((meta) => fetchIndexKlines(meta, { ...deps, bars: 80 })))
  const klinesByCode = new Map()
  klineResults.forEach((result, index) => {
    const meta = CORE_INDICES[index]
    if (result.status === 'fulfilled') klinesByCode.set(meta.code, result.value.klines)
    else warnings.push(result.reason instanceof Error ? result.reason.message : String(result.reason))
  })

  const rows = CORE_INDICES.map((meta) => {
    const quote = quotes?.find((item) => item.code === meta.code) ?? null
    const klines = klinesByCode.get(meta.code) ?? []
    if (quote === null && klines.length === 0) return null
    const analyzed = analyzeIndex({
      quote: { ...(quote ?? {}), code: meta.code, name: meta.name, role: meta.role },
      klines,
    })
    return analyzed
  }).filter(Boolean)

  const core = rows.filter((row) => row.role === 'core')
  const reference = rows.filter((row) => row.role === 'reference')
  const sentiment = rows.filter((row) => row.role === 'sentiment')

  const [breadthRaw, globalRaw, policyRaw, northbound] = await Promise.all([
    fetchBreadth({ ...deps, now }).catch((error) => {
      warnings.push(`涨停/跌停池：${error instanceof Error ? error.message : String(error)}`)
      return null
    }),
    import('./scan.js').then((mod) => mod.fetchGlobal(deps)).catch((error) => {
      warnings.push(`外盘：${error instanceof Error ? error.message : String(error)}`)
      return []
    }),
    fetchPolicyNews(deps).catch((error) => {
      warnings.push(`消息面：${error instanceof Error ? error.message : String(error)}`)
      return []
    }),
    fetchNorthbound(deps).catch(() => null),
  ])

  const sh = quotes?.find((item) => item.code === '000001') ?? null
  const sz = quotes?.find((item) => item.code === '399001') ?? null
  const total = Number(sh?.amount) + Number(sz?.amount)
  const shBars = klinesByCode.get('000001') ?? []
  const szBars = klinesByCode.get('399001') ?? []
  let prevTotal = Number(shBars[shBars.length - 2]?.amount) + Number(szBars[szBars.length - 2]?.amount)
  if (!Number.isFinite(prevTotal)) {
    // Sina bars carry no turnover; Eastmoney does. Two bars are enough.
    const [shAmounts, szAmounts] = await Promise.all([
      fetchIndexAmounts(CORE_INDICES[0], deps).catch(() => []),
      fetchIndexAmounts(CORE_INDICES[3], deps).catch(() => []),
    ])
    const previous = (bars) => (bars.length >= 2 ? Number(bars[bars.length - 2].amount) : Number.NaN)
    prevTotal = previous(shAmounts) + previous(szAmounts)
    if (!Number.isFinite(prevTotal)) warnings.push('两市前一日成交额：数据源未返回，量能维度降级为数据存疑')
  }
  const turnover = turnoverVerdict({ total, prev: prevTotal })

  const up = Number(sh?.up) + Number(sz?.up)
  const down = Number(sh?.down) + Number(sz?.down)
  const flat = Number(sh?.flat) + Number(sz?.flat)
  const breadth = breadthVerdict({
    up: Number.isFinite(up) && up + down > 0 ? up : null,
    down: Number.isFinite(down) && up + down > 0 ? down : null,
    flat: Number.isFinite(flat) ? flat : null,
    limitUp: breadthRaw?.limitUp ?? null,
    limitDown: breadthRaw?.limitDown ?? null,
    broken: breadthRaw?.broken ?? null,
    lianban: breadthRaw?.lianban ?? null,
  })

  const global = globalVerdict(globalRaw)
  const regime = classifyRegime({ indices: rows, turnover, breadth, global })
  const trend = trendVerdict(rows)

  const news = pickPolicyNews(policyRaw, { now, days: 14, limit: 8 })
  const toneCounts = news.reduce((acc, item) => {
    acc[item.tone] = (acc[item.tone] ?? 0) + 1
    return acc
  }, { 利好: 0, 利空: 0, 中性: 0 })
  const newsVerdict = news.length === 0
    ? { label: '数据存疑', evidence: ['近 14 天快讯里没有取到政策类条目'], quality: 'missing' }
    : {
      label: toneCounts.利空 > toneCounts.利好 ? '偏空' : toneCounts.利好 > toneCounts.利空 ? '偏多' : '中性',
      evidence: [`近 14 天政策类快讯 ${news.length} 条：利好 ${toneCounts.利好} / 利空 ${toneCounts.利空} / 中性 ${toneCounts.中性}`],
      quality: 'partial',
    }

  const volumeVerdict = turnover.quality === 'ok'
    ? {
      label: `${turnover.label}${Number.isFinite(core[0]?.change_pct) ? (core[0].change_pct > 0 ? '，量价配合' : '，价跌量增需警惕') : ''}`,
      evidence: [
        `两市成交 ${(turnover.total / 1e8).toFixed(0)} 亿，前一日 ${(turnover.prev / 1e8).toFixed(0)} 亿（${pct(turnover.change_pct)}）`,
        core[0] !== undefined ? `上证 ${pct(core[0].change_pct)}` : '上证涨跌缺失',
      ],
      quality: 'ok',
    }
    : { label: '数据存疑', evidence: ['成交额或前一日成交额缺失'], quality: 'missing' }

  const breadthDim = {
    label: breadth.label,
    evidence: [
      breadth.ratio !== null ? `涨跌家数比 ${breadth.ratio}（${breadth.up ?? '—'} 涨 / ${breadth.down ?? '—'} 跌）` : '涨跌家数缺失',
      breadth.limit_up !== null ? `涨停 ${breadth.limit_up} 家，跌停 ${breadth.limit_down ?? '—'} 家` : '涨停池缺失',
      breadth.broken_rate_pct !== null ? `炸板率 ${breadth.broken_rate_pct}%，连板高度 ${breadth.lianban_height ?? '—'} 板` : '炸板率缺失',
      northbound === null ? '北向资金：数据源不可用' : northbound.available ? `北向资金净流入 ${northbound.net_amount} 元` : northbound.note,
    ],
    quality: breadth.quality,
  }

  const globalDim = {
    label: global.label,
    evidence: [
      global.rows.map((row) => `${row.name} ${pct(row.change_pct)}`).join('，'),
      Number.isFinite(global.us_avg_pct) ? `美股均值 ${pct(global.us_avg_pct)}` : '美股均值缺失',
      '只标注对 A 股开盘的情绪传导，不等同基本面',
    ],
    quality: global.quality,
  }

  const plan = positionPlan(regime.label, { breadth, turnover })
  const missing = [trend, volumeVerdict, breadthDim, globalDim, newsVerdict].filter((item) => item.quality === 'missing').length
  const overall = missing === 0 ? 'ok' : missing >= 3 ? 'missing' : 'partial'

  const headlineBits = []
  if (Number.isFinite(core[0]?.change_pct)) headlineBits.push(`上证 ${pct(core[0].change_pct)}`)
  if (breadth.ratio !== null) headlineBits.push(`两市 ${breadth.up} 涨 / ${breadth.down} 跌`)
  if (Number.isFinite(breadth.limit_down)) headlineBits.push(`跌停 ${breadth.limit_down} 家`)
  const headline = headlineBits.length > 0 ? headlineBits.join('，') : '核心数据缺失，见各项数据存疑标注'

  return {
    ok: true,
    as_of: new Date(now).toISOString(),
    regime: { label: regime.label, score: regime.score, basis: regime.basis, components: regime.components },
    headline: `${regime.label}：${headline}`,
    indices: { core, reference, sentiment },
    turnover,
    breadth,
    global,
    northbound,
    news: { items: news, tone_counts: toneCounts, quality: newsVerdict.quality },
    dimensions: [
      { id: 'trend', title: '趋势', ...trend },
      { id: 'volume', title: '量能', ...volumeVerdict },
      { id: 'breadth', title: '宽度与情绪', ...breadthDim },
      { id: 'global', title: '外盘映射', ...globalDim },
      { id: 'news', title: '政策与消息面', ...newsVerdict },
    ],
    position: plan,
    data_quality: overall,
    warnings,
    discipline: '只给条件判断与应对预案，不做点位预测；创业板/科创板仅作情绪参考，不展开个股推荐。',
  }
}
