/**
 * Candidate scanner: builds a liquid universe, keeps main-board stocks only,
 * then scores every candidate on the Host side.
 *
 * Board filtering lives here, not in a prompt: `isMainBoard` is the single
 * gate for the scan universe and is applied again to the final candidates.
 * Scoring is deterministic and pure so it can be unit tested without network.
 *
 * @module dsh-stock-tracker/scan
 */
import { createTushare } from './tushare.js';

/** Shanghai/Shenzhen main board prefixes (600/601/603/605 and 000/001/002/003). */
export const MAIN_BOARD_CODE = /^(600|601|603|605|000|001|002|003)\d{3}$/;
/** Growth board (300/301) and STAR market (688/689) codes, never scanned. */
export const EXCLUDED_BOARD_CODE = /^(300|301|688|689)\d{3}$/;

const BOARD_LABEL = '主板（沪 600/601/603/605，深 000/001/002/003）';
const BOARD_NOTE = '300/301（创业板）与 688/689（科创板）在实现里被过滤，不会出现在结果中';

const CATALYST_KEYWORDS = [
  '预增', '扭亏', '业绩快报', '中标', '重大合同', '签订', '订单', '回购', '增持',
  '分红', '利润分配', '重组', '收购', '获批', '涨价', '提价', '战略合作', '定增',
];

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

/**
 * Main-board test used by both the universe builder and the final guard.
 * Anything that is not exactly six digits, or that carries a growth/STAR
 * prefix, is rejected.
 */
export function isMainBoard(code) {
  const text = typeof code === 'string' ? code.trim() : '';
  if (!/^\d{6}$/.test(text)) return false;
  if (EXCLUDED_BOARD_CODE.test(text)) return false;
  return MAIN_BOARD_CODE.test(text);
}

function round(value, digits = 2) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function pct(value) {
  const rounded = round(value, 2);
  return rounded === null ? '—' : `${rounded > 0 ? '+' : ''}${rounded.toFixed(2)}%`;
}

function mean(values) {
  const usable = values.filter((value) => Number.isFinite(value));
  if (usable.length === 0) return null;
  return usable.reduce((sum, value) => sum + value, 0) / usable.length;
}

function average(values) {
  return mean(values);
}

/** Score 0-2 from relative main-capital inflow. */
export function scoreCapital({ netInflows = [], amounts = [] } = {}) {
  const inflow = netInflows.filter((value) => Number.isFinite(value));
  const turnover = amounts.filter((value) => Number.isFinite(value) && value > 0);
  const totalInflow = inflow.reduce((sum, value) => sum + value, 0);
  const totalTurnover = turnover.reduce((sum, value) => sum + value, 0);
  if (inflow.length === 0 || totalTurnover <= 0) {
    return { score: 0, reason: '资金数据缺失' };
  }
  const ratio = totalInflow / totalTurnover;
  const text = `主力净流入占成交额 ${pct(ratio * 100)}`;
  if (ratio >= 0.08) return { score: 2, reason: `${text}（强流入）` };
  if (ratio >= 0.02) return { score: 1, reason: `${text}（温和流入）` };
  return { score: 0, reason: `${text}（没有明显流入）` };
}

/** Score 0-2 from the 20-day moving-average structure. */
export function scoreTrend({ klines = [] } = {}) {
  const closes = klines.map((bar) => Number(bar?.close)).filter((value) => Number.isFinite(value));
  if (closes.length < 21) return { score: 0, reason: '日线不足 21 根，趋势无法判定' };
  const last = closes[closes.length - 1];
  const ma5 = average(closes.slice(-5));
  const ma20 = average(closes.slice(-20));
  const ret20 = (last / closes[closes.length - 21] - 1) * 100;
  const text = `收 ${round(last)}，20 日 ${pct(ret20)}，MA5 ${round(ma5)} / MA20 ${round(ma20)}`;
  if (last > ma20 && ma5 > ma20 && ret20 > 0) {
    return { score: 2, reason: `${text}（多头排列）` };
  }
  if (last > ma20) return { score: 1, reason: `${text}（站在 MA20 上方）` };
  return { score: 0, reason: `${text}（跌破 MA20）` };
}

/** Score 0-2 from announcements in the last 14 days. */
export function scoreCatalyst({ announcements = [], now = Date.now() } = {}) {
  const cutoff = now - 14 * 24 * 3600 * 1000;
  const recent = announcements.filter((item) => {
    const time = Date.parse(String(item?.date ?? ''));
    return Number.isFinite(time) && time >= cutoff;
  });
  if (recent.length === 0) return { score: 0, reason: '近 14 天没有公告' };
  for (const item of recent) {
    const text = `${item.title ?? ''} ${Array.isArray(item.columns) ? item.columns.join(' ') : ''}`;
    const hit = CATALYST_KEYWORDS.find((keyword) => text.includes(keyword));
    if (hit !== undefined) {
      return { score: 2, reason: `近 14 天公告含「${hit}」：${String(item.title ?? '').slice(0, 40)}` };
    }
  }
  return { score: 1, reason: `近 14 天有 ${recent.length} 条公告，但没有强催化关键词` };
}

/** Score 0-2 from the latest financial report. */
export function scorePerformance(fin = null) {
  if (fin === null || typeof fin !== 'object') return { score: 0, reason: '没有拿到最新财报数据' };
  const { revenueYoy, profitYoy, roe } = fin;
  if (!Number.isFinite(profitYoy) && !Number.isFinite(roe) && !Number.isFinite(revenueYoy)) {
    return { score: 0, reason: '最新财报缺少关键指标' };
  }
  const text = `营收同比 ${pct(revenueYoy)}，净利同比 ${pct(profitYoy)}，ROE ${pct(roe)}`;
  if (profitYoy > 15 && revenueYoy > 0 && roe > 10) return { score: 2, reason: `${text}（增速与回报俱佳）` };
  if (profitYoy > 0 || roe > 8) return { score: 1, reason: `${text}（基本面平稳）` };
  return { score: 0, reason: `${text}（增速或回报偏弱）` };
}

/** Score 0-2 from the overnight overseas tape (market-wide). */
export function scoreGlobal({ indices = [] } = {}) {
  const find = (code) => indices.find((item) => item?.code === code);
  const us = ['DJIA', 'NDX', 'SPX'].map(find).filter(Boolean).map((item) => Number(item.changePct)).filter(Number.isFinite);
  const hsi = find('HSI');
  const hsiChange = hsi !== undefined ? Number(hsi.changePct) : NaN;
  if (us.length === 0 && !Number.isFinite(hsiChange)) {
    return { score: 0, reason: '外盘数据缺失' };
  }
  const usAvg = mean(us);
  const text = `美股均值 ${pct(usAvg)}，恒生 ${pct(hsiChange)}`;
  const usUp = Number.isFinite(usAvg) && usAvg > 0;
  const hsiUp = Number.isFinite(hsiChange) && hsiChange > 0;
  if (usUp && hsiUp) return { score: 2, reason: `${text}（风险偏好回暖）` };
  if (usUp || hsiUp) return { score: 1, reason: `${text}（方向不一）` };
  return { score: 0, reason: `${text}（外盘偏弱）` };
}

async function requestJson(url, { timeoutMs = 9000, fetchImpl = fetch, init = {} } = {}) {
  const response = await fetchImpl(url, {
    ...init,
    headers: { 'user-agent': USER_AGENT, referer: 'https://quote.eastmoney.com/', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** Sina ranking list, used as the candidate pool (free, no credential). */
async function fetchRanking(kind, { timeoutMs, fetchImpl }) {
  const url = 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData'
    + `?page=1&num=80&sort=${kind}&asc=0&node=hs_a`;
  const rows = await requestJson(url, { timeoutMs, fetchImpl });
  if (!Array.isArray(rows)) throw new Error('榜单返回格式异常');
  return rows.map((row) => ({
    code: String(row.code ?? '').trim(),
    name: String(row.name ?? '').trim(),
    price: Number(row.trade),
    changePct: Number(row.changepercent),
    amount: Number(row.amount),
    turnoverRate: Number(row.turnoverratio),
    pe: Number(row.per),
    pb: Number(row.pb),
  }));
}

async function loadUniverse(deps) {
  const { timeoutMs, fetchImpl } = deps;
  const [gainers, liquid] = await Promise.all([
    fetchRanking('changepercent', { timeoutMs, fetchImpl }).catch(() => []),
    fetchRanking('amount', { timeoutMs, fetchImpl }).catch(() => []),
  ]);
  const merged = new Map();
  const excluded = new Set();
  for (const row of [...liquid, ...gainers]) {
    if (!isMainBoard(row.code)) {
      if (/^(300|301)\d{3}$/.test(row.code) || /^(688|689)\d{3}$/.test(row.code)) excluded.add(row.code);
      continue;
    }
    if (!merged.has(row.code)) merged.set(row.code, row);
  }
  const universe = [...merged.values()].sort((left, right) => (right.amount ?? 0) - (left.amount ?? 0));
  return {
    universe,
    counts: {
      universe: liquid.length + gainers.length,
      mainBoard: universe.length,
      excluded,
      excludedCodes: [...excluded],
    },
  };
}

/** Exchange prefix for a 6-digit code (sh / sz / bj). */
function marketPrefix(code) {
  if (/^(600|601|603|605|688|689)/.test(code)) return 'sh';
  if (/^(4|8)/.test(code)) return 'bj';
  return 'sz';
}

const shortMessage = (message) => String(message ?? '').slice(0, 80);

function parseTencentKlines(body, symbol) {
  const rows = body?.data?.[symbol]?.qfqday ?? body?.data?.[symbol]?.day;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('腾讯返回了空日线');
  return rows.map((row) => {
    const [date, , close, high, low, volume] = row;
    const price = Number(close);
    const lots = Number(volume);
    return {
      date: String(date ?? '').slice(0, 10),
      close: price,
      high: Number(high),
      low: Number(low),
      // Tencent gives turnover in lots (手), so proxy the traded value with close × lots × 100,
      // which is accurate enough for the capital-inflow-to-turnover ratio.
      amount: Number.isFinite(price) && Number.isFinite(lots) ? price * lots * 100 : Number.NaN,
    };
  }).filter((bar) => Number.isFinite(bar.close));
}

function parseSinaKlines(body) {
  if (!Array.isArray(body) || body.length === 0) throw new Error('新浪返回了空日线');
  return body.map((row) => {
    const close = Number(row?.close);
    const volume = Number(row?.volume);
    return {
      date: String(row?.day ?? '').slice(0, 10),
      close,
      high: Number(row?.high),
      low: Number(row?.low),
      amount: Number.isFinite(close) && Number.isFinite(volume) ? close * volume : Number.NaN,
    };
  }).filter((bar) => Number.isFinite(bar.close));
}

function parseEastmoneyKlines(body) {
  const rows = body?.data?.klines;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('东方财富返回了空日线');
  return rows.map((line) => {
    const [date, , close, high, low, , amount] = String(line).split(',');
    return { date, close: Number(close), high: Number(high), low: Number(low), amount: Number(amount) };
  }).filter((bar) => Number.isFinite(bar.close));
}

function parseFlowKlines(body) {
  const rows = body?.data?.klines;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('资金流返回空数据');
  return rows.map((line) => {
    const [date, net] = String(line).split(',');
    return { date, netAmount: Number(net) };
  }).filter((bar) => Number.isFinite(bar.netAmount));
}

/**
 * Daily klines: Tencent first, Sina second, Eastmoney last.
 * Eastmoney's push2his endpoint drops the connection on some networks (UND_ERR_SOCKET),
 * and Tencent's public kline endpoint needs no key at all.
 */
async function fetchDailyKlines(code, secid, deps) {
  const { timeoutMs, fetchImpl } = deps;
  const symbol = `${marketPrefix(code)}${code}`;
  const attempts = [
    {
      label: '腾讯',
      load: async () => parseTencentKlines(
        await requestJson(`https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${symbol},day,,,60,qfq`, { timeoutMs, fetchImpl }),
        symbol,
      ),
    },
    {
      label: '新浪',
      load: async () => parseSinaKlines(
        await requestJson(`https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${symbol}&scale=240&ma=no&datalen=60`, { timeoutMs, fetchImpl }),
      ),
    },
    {
      label: '东方财富',
      load: async () => parseEastmoneyKlines(
        await requestJson(`https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=1&end=20500101&lmt=60`, { timeoutMs, fetchImpl }),
      ),
    },
  ];
  const failures = [];
  for (const [index, attempt] of attempts.entries()) {
    try {
      const klines = await attempt.load();
      if (klines.length === 0) throw new Error('返回了空日线');
      if (index === 0) return { klines, source: attempt.label };
      return { klines, source: attempt.label, note: `日线改用${attempt.label}数据源（${failures.join('；')}）` };
    } catch (error) {
      failures.push(`${attempt.label}：${shortMessage(error instanceof Error ? error.message : error)}`);
    }
  }
  throw new Error(`日线三个接口都不可用：${failures.join('；')}`);
}

/**
 * Main-capital flows. Tencent has no usable public endpoint for this (`ff_` answers
 * with pv_none_match), so Eastmoney carries it: the intraday kline variant first, the
 * daykline variant second, because the former is blocked on some networks.
 */
async function fetchCapitalFlows(secid, deps) {
  const { timeoutMs, fetchImpl } = deps;
  try {
    const body = await requestJson(
      `https://push2.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=6&klt=101&secid=${secid}&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56`,
      { timeoutMs, fetchImpl },
    );
    return { flows: parseFlowKlines(body), source: '东方财富' };
  } catch (primary) {
    const primaryText = shortMessage(primary instanceof Error ? primary.message : primary);
    try {
      const body = await requestJson(
        `https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=6&klt=101&secid=${secid}&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56`,
        { timeoutMs, fetchImpl },
      );
      return { flows: parseFlowKlines(body), source: '东方财富（日线资金流）' };
    } catch (fallback) {
      const fallbackText = shortMessage(fallback instanceof Error ? fallback.message : fallback);
      throw new Error(`资金流两个接口都不可用：${primaryText} / ${fallbackText}`);
    }
  }
}

export async function fetchEastmoneyEnrichment(code, deps) {
  const { timeoutMs, fetchImpl } = deps;
  const market = /^(600|601|603|605|688|689)/.test(code) ? 1 : 0;
  const secid = `${market}.${code}`;

  const [kline, flow, announcements, fin] = await Promise.allSettled([
    fetchDailyKlines(code, secid, { timeoutMs, fetchImpl }),
    fetchCapitalFlows(secid, { timeoutMs, fetchImpl }),
    requestJson(
      `https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=8&page_index=1&ann_type=A&client_source=web&stock_list=${code}`,
      { timeoutMs, fetchImpl },
    ),
    requestJson(
      `https://datacenter.eastmoney.com/securities/api/data/v1/get?reportName=RPT_F10_FINANCE_MAINFINADATA&columns=APP_F10_MAINFINADATA&filter=${encodeURIComponent(`(SECUCODE="${code}.${market === 1 ? 'SH' : 'SZ'}")`)}&pageNumber=1&pageSize=1&sortTypes=-1&sortColumns=REPORT_DATE&source=HSF10&client=PC`,
      { timeoutMs, fetchImpl },
    ),
  ]);

  // A rejected leg is data the score cannot see, so say which one went missing
  // instead of silently scoring a stock on half its inputs.
  const errors = []
  const noteFailure = (label, settled) => {
    if (settled.status === 'fulfilled') return
    const reason = settled.reason instanceof Error ? settled.reason.message : String(settled.reason)
    errors.push(`${label}接口不可用：${reason.slice(0, 80)}`)
  }
  noteFailure('日线', kline)
  noteFailure('资金流', flow)
  noteFailure('公告', announcements)
  noteFailure('财务', fin)

  const klines = kline.status === 'fulfilled' ? kline.value.klines : [];
  const flows = flow.status === 'fulfilled' ? flow.value.flows : [];
  const sources = {
    klines: kline.status === 'fulfilled' ? kline.value.source : null,
    flows: flow.status === 'fulfilled' ? flow.value.source : null,
  };
  if (kline.status === 'fulfilled' && kline.value.note !== undefined) errors.push(kline.value.note);

  const anns = announcements.status === 'fulfilled' && Array.isArray(announcements.value?.data?.list)
    ? announcements.value.data.list.map((item) => ({
      date: String(item.notice_date ?? '').slice(0, 10),
      title: String(item.title ?? ''),
      columns: Array.isArray(item.columns) ? item.columns.map((column) => String(column.column_name ?? '')) : [],
    }))
    : [];

  const report = fin.status === 'fulfilled' ? fin.value?.result?.data?.[0] : null;
  const financial = report !== null && report !== undefined
    ? {
      period: String(report.REPORT_DATE_NAME ?? report.REPORT_DATE ?? '').slice(0, 10),
      revenueYoy: Number(report.TOTALOPERATEREVETZ),
      profitYoy: Number(report.PARENTNETPROFITTZ),
      roe: Number(report.ROEJQ),
    }
    : null;

  return { klines, flows, anns, financial, errors, sources };
}

export async function fetchTushareEnrichment(code, deps) {
  const { tushare, now } = deps;
  const start = new Date(now - 14 * 24 * 3600 * 1000);
  const startDate = `${start.getFullYear()}${String(start.getMonth() + 1).padStart(2, '0')}${String(start.getDate()).padStart(2, '0')}`;
  const [kline, flow, announcements, fin] = await Promise.allSettled([
    tushare.daily(code, 60),
    tushare.moneyflow(code, 6),
    tushare.announcements(code, startDate),
    tushare.finaIndicator(code),
  ]);
  return {
    klines: kline.status === 'fulfilled' ? kline.value : [],
    flows: flow.status === 'fulfilled' ? flow.value.map((bar) => ({ date: bar.date, netAmount: bar.netAmount })) : [],
    anns: announcements.status === 'fulfilled' ? announcements.value : [],
    financial: fin.status === 'fulfilled' ? fin.value : null,
    errors: [kline, flow, announcements, fin]
      .filter((result) => result.status === 'rejected')
      .map((result) => (result.reason instanceof Error ? result.reason.message : String(result.reason))),
  };
}

const GLOBAL_SECIDS = '100.DJIA,100.NDX,100.SPX,100.HSI,100.N225';

export async function fetchGlobal(deps) {
  const { timeoutMs, fetchImpl } = deps;
  const payload = await requestJson(
    `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=${GLOBAL_SECIDS}&fields=f2,f3,f12,f14`,
    { timeoutMs, fetchImpl },
  );
  const diff = payload?.data?.diff;
  if (!Array.isArray(diff)) throw new Error('外盘返回格式异常');
  return diff.map((item) => ({
    code: String(item.f12 ?? ''),
    name: String(item.f14 ?? ''),
    price: Number(item.f2),
    changePct: Number(item.f3),
  }));
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * Score every main-board candidate and return the best `limit` of them.
 *
 * @param {{
 *   settings: { provider: string, token?: string, maxCandidates: number, limit: number, timeoutMs: number },
 *   fetchImpl?: typeof fetch,
 *   now?: number,
 *   tushare?: ReturnType<typeof createTushare>,
 * }} options
 */
/**
 * Suggested price levels around the current quote, as fixed offsets.
 * They are deliberately simple and deterministic: the same formula backs the
 * tool, the /scan route and the page, so the numbers can never disagree.
 * @param {number} price
 * @returns {{trial: number, add1: number, add2: number, reduce: number, stop: number}}
 */
export function levelsFor(price) {
  const base = Number(price);
  if (!Number.isFinite(base) || base <= 0) {
    return { trial: 0, add1: 0, add2: 0, reduce: 0, stop: 0 };
  }
  return {
    trial: round(base * 0.98),
    add1: round(base * 0.96),
    add2: round(base * 0.93),
    reduce: round(base * 1.1),
    stop: round(base * 0.94),
  };
}


const DIM_LABELS = {
  capital: '资金',
  trend: '趋势',
  catalyst: '催化',
  performance: '业绩',
  global: '外盘',
};

const DIM_KEYS = ['capital', 'trend', 'catalyst', 'performance', 'global'];

/**
 * Turn the five per-dimension scores plus the price ladder into the two lists
 * the page shows under a selected row: why it is recommended (opportunity) and
 * what could go wrong (risk). Deterministic and server-side, so the page never
 * invents a reason the model cannot see in the tool result.
 * @param {{
 *   scores?: Record<string, number>,
 *   reasons?: Record<string, string>,
 *   levels?: {trial?: number, add1?: number, add2?: number, reduce?: number, stop?: number},
 *   price?: number, changePct?: number, turnoverRate?: number, pe?: number,
 *   scoreTotal?: number, held?: boolean, heldCost?: number, heldPnlPct?: number,
 * }} input
 * @returns {{opportunity: string[], risk: string[]}}
 */
export function describeCandidate(input) {
  const scores = input?.scores ?? {};
  const reasons = input?.reasons ?? {};
  const levels = input?.levels ?? {};
  const price = Number(input?.price);
  const opportunity = [];
  const risk = [];

  for (const key of DIM_KEYS) {
    const score = Number.isFinite(scores[key]) ? scores[key] : 0;
    const reason = typeof reasons[key] === 'string' ? reasons[key] : '';
    if (score >= 2) opportunity.push(`${DIM_LABELS[key]}满分：${reason}`);
    else if (score === 0) risk.push(`${DIM_LABELS[key]}没给分：${reason}`);
  }

  if (Number.isFinite(price) && price > 0 && Number.isFinite(levels.trial) && levels.trial > 0) {
    const gap = ((price - levels.trial) / price) * 100;
    if (gap > 0.3) {
      opportunity.push(`现价 ${round(price)} 比试仓价 ${round(levels.trial)} 高 ${round(gap)}%，等回踩到试仓价再进，止损空间更小`);
    } else {
      opportunity.push(`现价已到试仓价 ${round(levels.trial)} 附近，可以按试仓价分批建仓`);
    }
  }
  if (Number.isFinite(input?.changePct) && input.changePct <= -3) {
    opportunity.push(`今日回调 ${round(Math.abs(input.changePct))}%，恐慌盘更容易给出好的试仓价`);
  }
  if (input?.held === true) {
    opportunity.push(`已持仓，成本 ${round(input.heldCost)}，${input.heldPnlPct >= 0 ? '浮盈' : '浮亏'} ${round(Math.abs(input.heldPnlPct ?? 0))}%，回踩 ${round(levels.add1)} 附近可考虑加仓`);
  }

  if (Number.isFinite(levels.stop) && levels.stop > 0 && Number.isFinite(price) && price > 0) {
    const down = ((price - levels.stop) / price) * 100;
    risk.push(`跌破 ${round(levels.stop)}（较现价 −${round(down)}%）就按纪律离场，不要扛单`);
  }
  if (Number.isFinite(input?.turnoverRate) && input.turnoverRate >= 8) {
    risk.push(`换手率 ${round(input.turnoverRate)}%，筹码交换剧烈，波动可能明显放大`);
  }
  if (Number.isFinite(input?.pe) && input.pe >= 60) {
    risk.push(`市盈率 ${round(input.pe)} 倍，估值不便宜，业绩不及预期时回撤会更快`);
  }
  if (Number.isFinite(input?.scoreTotal) && input.scoreTotal <= 4) {
    risk.push(`综合评分 ${input.scoreTotal}/10，只有单项亮点，建议只用试仓仓位`);
  }
  if (risk.length === 0) {
    risk.push('模型没有标记出明显风险因子，但单只股票的风险始终存在，先小仓位试错');
  }
  if (opportunity.length === 0) {
    opportunity.push('五个维度都没拿到满分，暂时不构成明确机会，等趋势或资金转强再看');
  }
  return { opportunity: opportunity.slice(0, 5), risk: risk.slice(0, 4) };
}

export async function scan(options) {
  const settings = options?.settings ?? {};
  const fetchImpl = options?.fetchImpl ?? fetch;
  const now = Number.isFinite(options?.now) ? options.now : Date.now();
  const timeoutMs = Number.isFinite(settings.timeoutMs) ? settings.timeoutMs : 9000;
  const provider = settings.provider === 'tushare' ? 'tushare' : 'eastmoney';
  const deps = {
    timeoutMs,
    fetchImpl,
    now,
    tushare: provider === 'tushare'
      ? options?.tushare ?? createTushare({ token: settings.token ?? '', timeoutMs, fetchImpl })
      : null,
  };

  const { universe, counts } = await loadUniverse(deps);
  if (universe.length === 0) {
    throw new Error('候选池为空：榜单接口没有返回可用的主板标的');
  }
  const pool = universe.slice(0, Number.isFinite(settings.maxCandidates) ? settings.maxCandidates : 20);
  const holdings = new Map()
  for (const position of Array.isArray(options?.holdings) ? options.holdings : []) {
    const code = typeof position?.code === 'string' ? position.code : ''
    const cost = Number(position?.price)
    if (code && Number.isFinite(cost) && cost > 0) holdings.set(code, cost)
  }
  const resultLimit = Number.isFinite(options?.limit) ? options.limit : (Number.isFinite(settings.limit) ? settings.limit : 10);

  let global = null;
  let globalError = null;
  try {
    global = await fetchGlobal(deps);
  } catch (error) {
    globalError = error instanceof Error ? error.message : String(error);
  }
  const globalScore = scoreGlobal({ indices: global ?? [] });

  const warnings = [];
  const candidates = await mapLimit(pool, 6, async (row) => {
    let enrichment;
    try {
      enrichment = provider === 'eastmoney'
        ? await fetchEastmoneyEnrichment(row.code, deps)
        : await fetchTushareEnrichment(row.code, deps);
    } catch (error) {
      warnings.push(`${row.code} 扩展数据失败：${error instanceof Error ? error.message : String(error)}`);
      enrichment = { klines: [], flows: [], anns: [], financial: null };
    }
    if (Array.isArray(enrichment.errors)) {
      for (const message of enrichment.errors) warnings.push(`${row.code} ${message}`);
    }
    const capital = scoreCapital({
      netInflows: enrichment.flows.map((bar) => bar.netAmount),
      amounts: enrichment.klines.slice(-5).map((bar) => bar.amount),
    });
    const trend = scoreTrend({ klines: enrichment.klines });
    const catalyst = scoreCatalyst({ announcements: enrichment.anns, now });
    const performance = scorePerformance(enrichment.financial);
    const scores = { capital, trend, catalyst, performance, global: globalScore };
    const total = capital.score + trend.score + catalyst.score + performance.score + globalScore.score;
    const price = round(row.price);
    const heldCost = holdings.get(row.code);
    const held = heldCost !== undefined;
    const heldPnlPct = held && heldCost > 0 ? round(((price - heldCost) / heldCost) * 100, 2) : 0;
    const levels = levelsFor(price);
    return {
      code: row.code,
      name: row.name,
      price,
      change_pct: round(row.changePct),
      turnover_rate: round(row.turnoverRate),
      amount: round(row.amount, 0),
      pe: round(row.pe),
      score_total: total,
      scores: {
        capital: capital.score,
        trend: trend.score,
        catalyst: catalyst.score,
        performance: performance.score,
        global: globalScore.score,
      },
      reasons: {
        capital: capital.reason,
        trend: trend.reason,
        catalyst: catalyst.reason,
        performance: performance.reason,
        global: globalScore.reason,
      },
      levels,
      held,
      held_cost: held ? round(heldCost, 4) : 0,
      held_pnl_pct: heldPnlPct,
      detail: describeCandidate({
        scores: {
          capital: capital.score,
          trend: trend.score,
          catalyst: catalyst.score,
          performance: performance.score,
          global: globalScore.score,
        },
        reasons: {
          capital: capital.reason,
          trend: trend.reason,
          catalyst: catalyst.reason,
          performance: performance.reason,
          global: globalScore.reason,
        },
        levels,
        price,
        changePct: row.changePct,
        turnoverRate: row.turnoverRate,
        pe: row.pe,
        scoreTotal: total,
        held,
        heldCost,
        heldPnlPct,
      }),
    };
  });

  const excludedCodes = counts.excludedCodes ?? [];
  const excludedCount = (pattern) => excludedCodes.filter((code) => pattern.test(code)).length;

  const excludeHeld = options?.excludeHeld === true
  const visible = candidates.filter((candidate) => isMainBoard(candidate.code)
    && (excludeHeld ? candidate.held !== true : true))
  const dropped = candidates.filter((candidate) => candidate.held === true).length
  const ranked = visible
    .sort((left, right) => right.score_total - left.score_total || (right.amount ?? 0) - (left.amount ?? 0))
    .slice(0, resultLimit);

  return {
    ok: true,
    market: 'main_board',
    board: BOARD_LABEL,
    board_note: BOARD_NOTE,
    provider,
    credential: provider === 'tushare' ? '已从本机设置读取（不会出现在这里）' : '不需要',
    limit: resultLimit,
    scanned_at: new Date(now).toISOString(),
    counts: {
      universe: counts.universe,
      main_board: counts.mainBoard,
      scored: pool.length,
      returned: ranked.length,
      held_hidden: excludeHeld ? dropped : 0,
      filtered_out: counts.universe - counts.mainBoard,
      excluded_boards: {
        growth: excludedCount(/^(300|301)/),
        star: excludedCount(/^(688|689)/),
      },
    },
    filtered: {
      chuangye: excludedCount(/^(300|301)/),
      kechuang: excludedCount(/^(688|689)/),
    },
    global: {
      score: globalScore.score,
      reason: globalScore.reason,
      indices: global ?? [],
      error: globalError,
    },
    candidates: ranked,
    exclude_held: excludeHeld,
    warnings: warnings.slice(0, 12),
    scoring: {
      dimensions: ['capital 资金', 'trend 趋势', 'catalyst 催化', 'performance 业绩', 'global 外盘'],
      range: '每项 0-2 分，按 5 项加总排序',
      notes: [
        '资金：近 5 日主力净流入 / 近 5 日成交额',
        '趋势：收盘价与 MA5/MA20 的关系、20 日涨幅',
        '催化：近 14 天公告数量与强催化关键词',
        '业绩：最新报告期营收同比、净利同比、ROE',
        '外盘：美股三大均值与恒生当日涨跌',
      ],
    },
    disclaimer: '评分只是把公开数据压成便于排序的 0-2 分，不是投资建议。',
  };
}
