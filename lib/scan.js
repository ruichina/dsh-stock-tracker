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
import { weightsFor } from './factor-store.js';
import { ACTIONS, decideAction } from './decide.js';
import { cacheDir, cacheTtlMs, configureCache, defaultCacheDir, through } from './cache.js';
import {
  buildCrossSection, calibrate, describeFactors, percentiles, resolveWeights, scoreCrossSection,
} from './factors.js';
import { buildLadder, readStructure, sizingFor } from './levels.js';
import { readSignals } from './signals.js';
import { fetchPeerMoves, peersForIndustry, scorePeerMoves } from './sector-map.js';
import { recordScan } from './review-store.js';
import { annotateAndSave } from './reco-store.js';
import { blendPerformance, deductRatio, valuationScore } from './fundamentals.js';

/** Ranking rows sometimes omit the day change; a verdict still needs one. */
function theChangePct(row) {
  const value = Number(row?.changePct);
  return Number.isFinite(value) ? value : 0;
}

/** Shanghai/Shenzhen main board prefixes (600/601/603/605 and 000/001/002/003). */
export const MAIN_BOARD_CODE = /^(600|601|603|605|000|001|002|003)\d{3}$/;
/** Growth board (300/301) and STAR market (688/689) codes, never scanned. */
export const EXCLUDED_BOARD_CODE = /^(300|301|688|689)\d{3}$/;

const BOARD_LABEL = '主板（沪 600/601/603/605，深 000/001/002/003）';
const BOARD_NOTE = '300/301（创业板）与 688/689（科创板）在实现里被过滤，不会出现在结果中';

const CATALYST_KEYWORDS = [
  '预增', '扭亏', '业绩快报', '业绩预告', '中标', '重大合同', '签订', '订单', '回购',
  '增持', '分红', '利润分配', '重组', '收购', '获批', '涨价', '提价', '战略合作', '定增',
  '股权激励', '员工持股', '调研', '扩产', '投产', '新品', '量产', '专利', '认证',
];

/** Announcements that read as bad news; they lower the catalyst score and feed the risk list. */
const RISK_KEYWORDS = [
  '减持', '解禁', '质押', '问询', '立案', '处罚', '诉讼', '预亏', '亏损', '商誉减值', '退市', '风险提示',
];

/**
 * Dimension weights of the composite score. Each dimension is already on a
 * 0–2 scale, so the weighted sum stays in 0–2 and `weightedScore` maps it to
 * the 0–10 scale the list shows.
 */
export const DIMENSION_WEIGHTS = { trend: 0.30, capital: 0.25, performance: 0.20, catalyst: 0.15, global: 0.10 };

/** Announcement types that veto a candidate for the next two weeks. */
export const VETO_KEYWORDS = ['减持', '问询', '解禁'];
/** A veto caps the score instead of deleting the row, so the user sees why. */
export const VETO_CEILING = 5;
/** Anything below this is dropped from the list entirely. */
/** 候选池卫生检查：这些票连打分都不该进，理由进 rejected 列表留痕。 */
export function rejectionFor({ name = '', structure = null, amount = 0, held = false } = {}) {
  if (held) return null;
  if (/ST|退/.test(String(name))) return 'ST／退市风险';
  if (structure && Number.isFinite(structure.count) && structure.count > 0 && structure.count < 60) return '上市不足 60 日';
  if (structure && structure.oneWord === true) return '一字板';
  if (structure && Number.isFinite(structure.ret20) && structure.ret20 > 60) return '近 20 日涨幅超过 60%';
  if (Number.isFinite(amount) && amount > 0 && amount < 2e8) return '成交额不足 2 亿';
  return null;
}

export const LOW_SCORE_FLOOR = 5;
/** Building a position needs this score *and* capital ≥ 1 *and* a non-weak tape. */
export const BUILD_FLOOR = 8;
/** Below this band a candidate is only worth watching, never a buy order. */
export const WATCH_FLOOR = 6.5;

/** Real catalysts: a buyback or an earnings pre-announcement is worth 2 points. */
const STRONG_CATALYST = ['回购', '业绩预告', '预增', '预盈', '扭亏', '业绩快报'];

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

/** One upstream request budget, shared by the tool, the routes and the tests. */
const DEFAULT_TIMEOUT_MS = 10000;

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

/** Score 0-2 from announcements in the last 30 days. */
export function scoreCatalyst({ announcements = [], now = Date.now() } = {}) {
  const cutoff = now - 30 * 24 * 3600 * 1000;
  const recent = announcements.filter((item) => {
    const time = Date.parse(String(item?.date ?? ''));
    return Number.isFinite(time) && time >= cutoff;
  }).sort((left, right) => Date.parse(String(right?.date ?? '')) - Date.parse(String(left?.date ?? '')));

  const events = recent.slice(0, 8).map((item) => {
    const text = `${item.title ?? ''} ${Array.isArray(item.columns) ? item.columns.join(' ') : ''}`;
    const negative = RISK_KEYWORDS.find((keyword) => text.includes(keyword));
    const strong = STRONG_CATALYST.find((keyword) => text.includes(keyword));
    const weak = CATALYST_KEYWORDS.find((keyword) => text.includes(keyword));
    // A buyback *plan* is intent; only one already moving (进展/实施/完成/注销)
    // earns the strong tag. Same idea for an earnings pre-announcement without
    // numbers yet.
    const planOnly = strong === '回购'
      && !['进展', '实施', '完成', '注销', '结果', '首次回购'].some((word) => text.includes(word));
    const strongWeight = strong !== undefined && planOnly !== true;
    const sign = negative !== undefined ? 'risk' : (strongWeight || weak !== undefined ? 'positive' : 'neutral');
    return {
      date: String(item.date ?? '').slice(0, 10),
      title: String(item.title ?? '').slice(0, 60),
      type: negative ?? strong ?? weak ?? '公告',
      sign,
      // A buyback or an earnings pre-announcement is a real trigger; an ordinary
      // notice or an investor-relations reply must never earn the full 2 points.
      strength: negative !== undefined ? 'risk' : (strongWeight ? 'strong' : (weak !== undefined ? 'weak' : 'neutral')),
    };
  });

  const veto = events.find((event) => event.sign === 'risk' && VETO_KEYWORDS.some((keyword) => event.type === keyword || event.title.includes(keyword)));
  if (recent.length === 0) return { score: 0, reason: '近 14 天没有公告', events, strong: false, veto: false };
  const strongEvent = events.find((event) => event.strength === 'strong');
  const weakEvent = events.find((event) => event.strength === 'weak');
  const risk = events.find((event) => event.sign === 'risk');
  if (risk !== undefined && veto !== undefined) {
    return {
      score: 0,
      reason: `近 14 天有${veto.type}公告「${veto.title}」，本轮只观察`,
      events,
      strong: false,
      veto: true,
    };
  }
  if (strongEvent !== undefined) {
    const suffix = risk !== undefined ? `；同时有风险公告「${risk.type}」` : '';
    return {
      score: risk !== undefined ? 1 : 2,
      reason: `强催化「${strongEvent.type}」：${strongEvent.title}${suffix}`,
      events,
      strong: true,
      veto: false,
    };
  }
  if (risk !== undefined) {
    return { score: 0, reason: `近 14 天有风险公告「${risk.type}」：${risk.title}`, events, strong: false, veto: false };
  }
  if (weakEvent !== undefined) {
    return { score: 1, reason: `一般催化「${weakEvent.type}」：${weakEvent.title}（不计满分）`, events, strong: false, veto: false };
  }
  return { score: 1, reason: `近 14 天有 ${recent.length} 条普通公告，没有强催化`, events, strong: false, veto: false };
}

/**
 * Weighted 0–10 score from the five 0–2 dimensions.
 * The weights live in `DIMENSION_WEIGHTS` so the tool description, the README
 * and the code cannot drift apart.
 */
export function weightedScore(scores = {}) {
  let sum = 0;
  for (const [dimension, weight] of Object.entries(DIMENSION_WEIGHTS)) {
    sum += (Number(scores?.[dimension]) || 0) * weight;
  }
  return round(sum * 5, 2);
}

/**
 * Grade an empty-position candidate into the four tiers the user asked for:
 * build (≥8 + capital ≥1 + tape not weak), watch-for-pullback (6.5–7.9),
 * weak watch (5–6.4, never a buy order) and drop (<5).
 *
 * Every tier that is not `open` must hand back an explicit trigger condition,
 * otherwise the UI would show a price with no instruction.
 */
export function tierFor({ total, scores, levels, vetoed = false } = {}) {
  const capital = Number(scores?.capital) || 0;
  const tape = Number(scores?.global) || 0;
  const trial = Number(levels?.trial) || 0;
  const add2 = Number(levels?.add2) || 0;
  const stop = Number(levels?.stop) || 0;
  if (total >= BUILD_FLOOR && capital >= 1 && tape > 0 && !vetoed) {
    return {
      action: 'open',
      confidence: total >= 9 ? 0.8 : 0.7,
      trigger: `先用 1/3 试仓仓位在 ${trial.toFixed(2)} 附近建仓，跌破 ${stop.toFixed(2)} 止损，回踩 ${trial.toFixed(2)} 不破再加。`,
      oneLiner: `${total.toFixed(1)}/10，资金 ${capital.toFixed(1)}、外盘不弱，可以建仓。`,
    };
  }
  if (total >= WATCH_FLOOR) {
    const blocked = [];
    if (capital < 1) blocked.push(`资金只有 ${capital.toFixed(1)}`);
    if (tape <= 0) blocked.push('外盘偏弱');
    if (vetoed) blocked.push('近 14 天有减持/问询/解禁');
    const why = blocked.length > 0 ? `（${blocked.join('、')}，暂不建仓）` : '';
    return {
      action: 'wait',
      confidence: 0.5,
      trigger: `等到回踩 ${trial.toFixed(2)}（−2%）且当日不破 ${add2.toFixed(2)}（−7%）再分批建仓；没到这个价就不动手。`,
      oneLiner: `${total.toFixed(1)}/10，观察待回踩${why}。`,
    };
  }
  if (total >= LOW_SCORE_FLOOR) {
    return {
      action: 'weak',
      confidence: 0.35,
      trigger: `不挂买单；评分回到 ${WATCH_FLOOR} 以上、且回踩 ${trial.toFixed(2)} 不破再重新评估。`,
      oneLiner: `${total.toFixed(1)}/10，弱观察：不挂买单。`,
    };
  }
  return {
    action: 'drop',
    confidence: 0,
    trigger: '',
    oneLiner: `${total.toFixed(1)}/10，低于 ${LOW_SCORE_FLOOR} 分，已从列表剔除。`,
  };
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

async function requestJson(url, { timeoutMs = 10000, fetchImpl = fetch, init = {} } = {}) {
  const response = await fetchImpl(url, {
    ...init,
    headers: { 'user-agent': USER_AGENT, referer: 'https://quote.eastmoney.com/', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/**
 * Sina ranking list, used as the candidate pool (free, no credential).
 *
 * 用 sh_a + sz_a 两个节点而不是 hs_a：hs_a 把北交所（920xxx / 8xxxxx）也算进全 A，
 * 盘前所有票价格都是 0 时排序退化成按代码顺序，前三页会被 920xxx 整段占满，
 * 主板一只都捞不到（实测 09:20 前 300 行全是 920xxx，候选池直接为空）。
 * sh_a / sz_a 只含沪深两市，科创板与创业板留在池里由 isMainBoard 过滤掉。
 */
const RANKING_NODES = ['sh_a', 'sz_a'];

/** Sina ranking list, used as the candidate pool (free, no credential). */
async function fetchRanking(kind, { timeoutMs, fetchImpl, pages = 3, num = 100 }) {
  // 单页 80 行的池子太浅：百分位一名之差就是半分，行业/市值中性化也没有统计意义。
  const base = 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData';
  const depth = Math.max(1, pages);
  const pageList = await Promise.all(
    RANKING_NODES.flatMap((node) => Array.from({ length: depth }, (_, index) => requestJson(
      `${base}?sort=${kind}&asc=0&node=${node}&num=${num}&page=${index + 1}`,
      { timeoutMs, fetchImpl },
    ).catch(() => []))),
  );
  const raw = pageList.flat().filter((row) => row && typeof row.code === 'string');
  if (raw.length === 0) throw new Error('榜单返回格式异常');
  // 盘前（09:25 集合竞价撮合前）新浪把全部行情回 0，此时排序没有意义，
  // 继续往下算只会得到一堆 0 分候选，不如直接说明原因。
  if (!raw.some((row) => Number(row.trade) > 0)) {
    throw new Error('榜单行情尚未更新（盘前集合竞价 09:25 前无成交价），请开盘后再扫');
  }
  return raw.map((row) => ({
    code: String(row.code ?? '').trim(),
    name: String(row.name ?? '').trim(),
    price: Number(row.trade),
    open: Number(row.open),
    changePct: Number(row.changepercent),
    amount: Number(row.amount),
    turnoverRate: Number(row.turnoverratio),
    pe: Number(row.per),
    pb: Number(row.pb),
  }));
}

/**
 * One live row for a code that neither ranking board carried. A held stock that
 * is not a top gainer or a top-turnover name would otherwise never reach the
 * scanner, so its row is taken straight from Tencent's quote endpoint.
 */
async function fetchTencentQuoteRow(code, { timeoutMs = 10000, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`https://qt.gtimg.cn/q=${marketPrefix(code)}${code}`, {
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
  const fields = text.split('="')[1]?.split('~');
  if (!Array.isArray(fields) || fields.length < 40) throw new Error('腾讯行情字段不足');
  const raw = (index, scale = 1) => {
    const value = Number(fields[index]);
    return Number.isFinite(value) ? value * scale : Number.NaN;
  };
  // Tencent quotes report turnover in ten-thousand yuan (字段 37).
  const amountWan = raw(37);
  return {
    code,
    name: String(fields[1] ?? '').trim(),
    price: raw(3),
    open: raw(5),
    changePct: raw(32),
    amount: Number.isFinite(amountWan) ? amountWan * 1e4 : Number.NaN,
    turnoverRate: raw(38),
    pe: raw(39),
    pb: raw(46),
    from_quote_only: true,
  };
}

async function loadUniverse(deps) {
  const { timeoutMs, fetchImpl } = deps;
  // 两个榜单都空时把接口的原话带出去（盘前无价、接口挂掉、格式变了），
  // 只报「候选池为空」会让用户以为是自己设置的问题。
  const settled = await Promise.allSettled([
    fetchRanking('changepercent', { timeoutMs, fetchImpl }),
    fetchRanking('amount', { timeoutMs, fetchImpl }),
  ]);
  const gainers = settled[0].status === 'fulfilled' ? settled[0].value : [];
  const liquid = settled[1].status === 'fulfilled' ? settled[1].value : [];
  const rankingErrors = settled
    .filter((item) => item.status === 'rejected')
    .map((item) => shortMessage(item.reason?.message ?? item.reason));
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
    rankingErrors,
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
      volume: Number.isFinite(volume) ? volume : Number.NaN,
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
  // 东方财富的资金流行是 date,主力,小单,中单,大单,超大单（单位：元）
  return rows.map((line) => {
    const [date, main, small, mid, large, huge] = String(line).split(',');
    return {
      date,
      netAmount: Number(main),
      small: Number(small),
      mid: Number(mid),
      large: Number(large),
      super: Number(huge),
    };
  }).filter((bar) => Number.isFinite(bar.netAmount));
}

/**
 * Daily klines: Tencent first, Sina second, Eastmoney last.
 * Eastmoney's push2his endpoint drops the connection on some networks (UND_ERR_SOCKET),
 * and Tencent's public kline endpoint needs no key at all.
 */
/** When the Tencent K-line host started refusing us (WAF 501), for how long. */
let tencentBlockedUntil = 0;
const TENCENT_COOLDOWN_MS = 10 * 60 * 1000;

/** True while the Tencent K-line endpoint is believed to be blocking this host. */
export function tencentKlineBlocked(now = Date.now()) {
  return now < tencentBlockedUntil;
}

async function fetchDailyKlines(code, secid, deps) {
  const { timeoutMs, fetchImpl } = deps;
  // Calibration needs a few hundred bars; the scan itself only needs 60.
  const limit = Number.isFinite(deps?.bars) && deps.bars >= 30 ? Math.trunc(deps.bars) : 60;
  const symbol = `${marketPrefix(code)}${code}`;
  const attempts = [
    {
      label: '腾讯',
      load: async () => {
        const url = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${symbol},day,,,${limit},qfq`
        let lastError = null
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            return parseTencentKlines(await requestJson(url, { timeoutMs, fetchImpl }), symbol)
          } catch (error) {
            lastError = error
            // The WAF drops bursts; a short jittered pause is usually enough.
            await sleep(350 + Math.round(Math.random() * 350))
          }
        }
        throw lastError
      },
    },
    {
      label: '新浪',
      load: async () => parseSinaKlines(
        await requestJson(`https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${symbol}&scale=240&ma=no&datalen=${limit}`, { timeoutMs, fetchImpl }),
      ),
    },
    {
      label: '东方财富',
      load: async () => parseEastmoneyKlines(
        await requestJson(`https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=1&end=20500101&lmt=${limit}`, { timeoutMs, fetchImpl }),
      ),
    },
  ];
  const failures = [];
  const blocked = tencentKlineBlocked();
  if (blocked) failures.push('腾讯：WAF 限流冷却中');
  for (const [index, attempt] of attempts.entries()) {
    if (index === 0 && blocked) continue;
    try {
      const klines = await attempt.load();
      if (klines.length === 0) throw new Error('返回了空日线');
      if (index === 0) return { klines, source: attempt.label };
      return { klines, source: attempt.label, note: `日线改用${attempt.label}数据源（${failures.join('；')}）` };
    } catch (error) {
      const message = shortMessage(error instanceof Error ? error.message : error);
      if (attempt.label === '腾讯' && /50[0-9]|waf|html|JSON/i.test(String(message))) {
        tencentBlockedUntil = Date.now() + TENCENT_COOLDOWN_MS;
      }
      failures.push(`${attempt.label}：${message}`);
    }
  }
  throw new Error(`日线三个接口都不可用：${failures.join('；')}`);
}

/**
 * Daily bars for one code without the enrichment envelope. The level plan on
 * the positions page only needs bars + a quote, so it skips flows,
 * announcements and the financial report while reusing the same source chain.
 *
 * @param {string} code six-digit code
 * @param {{ timeoutMs?: number, fetchImpl?: typeof fetch, bars?: number }} [deps]
 * @returns {Promise<Array<{ date: string, open: number, close: number, high: number, low: number }>>}
 */
export async function dailyKlines(code, deps = {}) {
  const market = /^(600|601|603|605|688|689)/.test(code) ? 1 : 0;
  const result = await fetchDailyKlines(code, `${market}.${code}`, {
    timeoutMs: DEFAULT_TIMEOUT_MS,
    fetchImpl: fetch,
    ...deps,
  });
  return result.klines;
}

/**
 * Main-capital flows. Sina `MoneyFlow.ssl_qsfx_lscjfb` carries the daily rows
 * with no key and no per-IP quota worth worrying about, so it leads; Eastmoney's
 * fflow endpoint (and its daykline twin) stays as a fallback because it is blocked
 * outright on some networks (`fetch failed`) — which is exactly how the 资金维度
 * used to come back as 「资金数据缺失」.
 */
function sinaFlowSymbol(code) {
  return `${marketPrefix(code)}${code}`;
}

function parseSinaFlows(body) {
  if (!Array.isArray(body) || body.length === 0) throw new Error('新浪资金流返回空数据');
  // 新浪按日期倒序返回；r0=超大单、r1=大单、r2=中单、r3=小单，*_net 是该档净额。
  return body.map((row) => {
    const superNet = Number(row?.r0_net);
    const largeNet = Number(row?.r1_net);
    const main = Number.isFinite(superNet) && Number.isFinite(largeNet)
      ? superNet + largeNet
      : Number(row?.netamount);
    return {
      date: String(row?.opendate ?? '').slice(0, 10),
      netAmount: main,
      small: Number(row?.r3_net),
      mid: Number(row?.r2_net),
      large: largeNet,
      super: superNet,
    };
  })
    .filter((bar) => bar.date !== '' && Number.isFinite(bar.netAmount))
    .sort((left, right) => left.date.localeCompare(right.date));
}

async function fetchCapitalFlows(code, deps) {
  const { timeoutMs, fetchImpl } = deps;
  const secid = `${/^(600|601|603|605|688|689)/.test(code) ? 1 : 0}.${code}`;
  const failures = [];
  try {
    const body = await requestJson(
      'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_lscjfb'
        + `?page=1&num=6&sort=opendate&asc=0&daima=${sinaFlowSymbol(code)}`,
      { timeoutMs, fetchImpl, init: { headers: { referer: 'https://finance.sina.com.cn/' } } },
    );
    return { flows: parseSinaFlows(body), source: '新浪资金流' };
  } catch (sinaError) {
    failures.push(`新浪 ${shortMessage(sinaError instanceof Error ? sinaError.message : sinaError)}`);
  }
  try {
    const body = await requestJson(
      `https://push2.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=6&klt=101&secid=${secid}&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56`,
      { timeoutMs, fetchImpl },
    );
    return { flows: parseFlowKlines(body), source: '东方财富' };
  } catch (primary) {
    failures.push(`东方财富 ${shortMessage(primary instanceof Error ? primary.message : primary)}`);
  }
  try {
    const body = await requestJson(
      `https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=6&klt=101&secid=${secid}&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56`,
      { timeoutMs, fetchImpl },
    );
    return { flows: parseFlowKlines(body), source: '东方财富（日线资金流）' };
  } catch (fallback) {
    failures.push(`东方财富日线 ${shortMessage(fallback instanceof Error ? fallback.message : fallback)}`);
  }
  throw new Error(`资金流三个接口都不可用：${failures.join(' / ')}`);
}

/** Tencent quote fallback for the snapshot: GBK text, 亿 in market-cap fields. */
async function fetchTencentSnapshot(code, { timeoutMs = 10000, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`https://qt.gtimg.cn/q=${marketPrefix(code)}${code}`, {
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
  const fields = text.split('="')[1]?.split('~');
  if (!Array.isArray(fields) || fields.length < 47) throw new Error('腾讯快照字段不足');
  const num = (index) => {
    const value = Number(fields[index]);
    return Number.isFinite(value) ? value : Number.NaN;
  };
  const marketCap = num(45);
  return {
    industry: null,
    marketCap: Number.isFinite(marketCap) && marketCap > 0 ? marketCap * 1e8 : null,
    pe: num(39),
    pb: num(46),
    turnoverRate: num(38),
    source: '腾讯行情',
  };
}

/** Sina quote fallback: plain CSV, no valuation and no industry. */
async function fetchSinaSnapshot(code, { timeoutMs = 10000, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`https://hq.sinajs.cn/list=${marketPrefix(code)}${code}`, {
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
  const fields = text.split('="')[1]?.split(',');
  if (!Array.isArray(fields) || fields.length < 32) throw new Error('新浪快照字段不足');
  const price = Number(fields[3]);
  if (!Number.isFinite(price) || price <= 0) throw new Error('新浪快照没有价格');
  return {
    industry: null,
    marketCap: null,
    pe: Number.NaN,
    pb: Number.NaN,
    turnoverRate: Number.NaN,
    source: '新浪行情',
  };
}

/**
 * Eastmoney's per-stock `stock/get` endpoint is unreliable from this host, while
 * the same server's batched `ulist.np` quote list keeps answering — and it carries
 * the industry name (f100) the cross-sectional neutralisation needs. One request
 * covers the whole pool.
 */
const SNAPSHOT_FIELDS = 'f2,f3,f8,f9,f12,f14,f20,f23,f100';

function snapshotFromUlistRow(row) {
  const num = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  };
  const industry = typeof row?.f100 === 'string' && row.f100.length > 0 && row.f100 !== '-' ? row.f100 : null;
  const marketCap = num(row?.f20);
  return {
    industry,
    marketCap: Number.isFinite(marketCap) && marketCap > 0 ? marketCap : null,
    pe: num(row?.f9),
    pb: num(row?.f23),
    turnoverRate: num(row?.f8),
    source: '东方财富快照',
  };
}

/**
 * Snapshot every code in one (chunked) quote-list call.
 *
 * 东财这批行情服务器会周期性抖 UND_ERR_SOCKET（实测 200 只一块时三次挂两次），
 * 而以前单次失败就把整块静默丢掉 —— 整池没有行业字段、sector-map 全线失效，
 * 就是被这种一次抖动打空的。所以这里块切小（60 只）并逐块重试三次：
 * 挂一块只丢 60 只，重试代价也低；三次都挂才放弃这一块。
 */
export async function fetchSnapshotBatch(codes, deps) {
  const { timeoutMs, fetchImpl } = deps;
  const list = [...new Set((Array.isArray(codes) ? codes : []).filter((code) => typeof code === 'string' && /^\d{6}$/.test(code)))];
  const snapshots = new Map();
  const chunkSize = 60;
  const attempts = 3;
  for (let index = 0; index < list.length; index += chunkSize) {
    const chunk = list.slice(index, index + chunkSize);
    const secids = chunk.map((code) => `${/^(600|601|603|605|688|689)/.test(code) ? 1 : 0}.${code}`).join(',');
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const body = await requestJson(
          `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&fields=${SNAPSHOT_FIELDS}&secids=${secids}`,
          { timeoutMs, fetchImpl },
        );
        for (const row of Array.isArray(body?.data?.diff) ? body.data.diff : []) {
          const code = String(row?.f12 ?? '');
          if (/^\d{6}$/.test(code)) snapshots.set(code, snapshotFromUlistRow(row));
        }
        break;
      } catch {
        if (attempt < attempts) await sleep(180 * attempt + Math.floor(Math.random() * 120));
      }
    }
  }
  return snapshots;
}

/**
 * 行业字段的第二条来路：`datacenter-web` 是东财另一台机器，跟 push2 那批
 * 时通时断的行情服务器不是一回事（实测 push2 八连挂的时候它 500ms 稳定返回），
 * 所以快照里 f100 拿不到行业时用它补齐，避免整池 industry=null 让行业中性化失效。
 */
const ORGINFO_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_F10_BASIC_ORGINFO&columns=SECURITY_CODE,EM2016&pageSize=200&source=HSF10&client=PC';

export async function fetchIndustryBatch(codes, deps) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = deps ?? {};
  const list = [...new Set((Array.isArray(codes) ? codes : []).filter((code) => typeof code === 'string' && /^\d{6}$/.test(code)))];
  const industries = new Map();
  const chunkSize = 60;
  for (let index = 0; index < list.length; index += chunkSize) {
    const chunk = list.slice(index, index + chunkSize);
    const filter = encodeURIComponent(`(SECURITY_CODE in (${chunk.map((code) => `"${code}"`).join(',')}))`);
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const body = await requestJson(`${ORGINFO_URL}&filter=${filter}`, { timeoutMs, fetchImpl });
        for (const row of Array.isArray(body?.result?.data) ? body.result.data : []) {
          const code = String(row?.SECURITY_CODE ?? '');
          const text = typeof row?.EM2016 === 'string' ? row.EM2016.trim() : '';
          if (/^\d{6}$/.test(code) && text.length > 0) industries.set(code, text);
        }
        break;
      } catch {
        if (attempt < 2) await sleep(200 * attempt + Math.floor(Math.random() * 100));
      }
    }
  }
  return industries;
}

/**
 * 行业统一从行业表取：行情那份（f100）是「白酒Ⅱ」这类二级简称，行业表是
 * 「食品饮料-饮料-白酒」这类三级全称，两套混在一个池子里做行业中性化，
 * 同一行业会被拆进不同分组。所以只要行业表给了值就一律以它为准，
 * 让整池的行业口径一致；行业表没覆盖到的票才退回行情自带的那份。
 */
function snapshotWithIndustry(code, snapshot, deps) {
  if (snapshot === null || snapshot === undefined) return snapshot;
  const fromTable = deps?.industryCache?.get?.(code);
  if (typeof fromTable === 'string' && fromTable.length > 0) {
    return { ...snapshot, industry: fromTable, industrySource: '东财行业表' };
  }
  return snapshot;
}

async function fetchSnapshot(code, deps) {
  const { timeoutMs, fetchImpl } = deps;
  const cached = deps?.snapshotCache?.get(code);
  if (cached !== undefined) return snapshotWithIndustry(code, cached, deps);
  const market = /^(600|601|603|605|688|689)/.test(code) ? 1 : 0;
  const failures = [];
  try {
    const body = await requestJson(
      `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&fields=${SNAPSHOT_FIELDS}&secids=${market}.${code}`,
      { timeoutMs, fetchImpl },
    );
    const row = Array.isArray(body?.data?.diff) ? body.data.diff[0] : null;
    if (row === null || row === undefined) throw new Error('快照没有返回数据');
    return snapshotWithIndustry(code, snapshotFromUlistRow(row), deps);
  } catch (primary) {
    failures.push(shortMessage(primary instanceof Error ? primary.message : primary));
  }
  for (const fallback of [fetchTencentSnapshot, fetchSinaSnapshot]) {
    try {
      return snapshotWithIndustry(code, await fallback(code, deps), deps);
    } catch (error) {
      failures.push(shortMessage(error instanceof Error ? error.message : error));
    }
  }
  throw new Error(`快照三个接口都不可用：${failures.join(' / ')}`);
}

/** Explain up to two factors of one dimension in plain text. */
function explain(list) {
  return (list ?? []).slice(0, 2).map((item) => `${item.label} ${item.text}`).join('，');
}

export async function fetchEastmoneyEnrichment(code, deps) {
  const { timeoutMs, fetchImpl } = deps;
  const market = /^(600|601|603|605|688|689)/.test(code) ? 1 : 0;
  const secid = `${market}.${code}`;

  const [kline, flow, announcements, fin, snapshot] = await Promise.allSettled([
    fetchDailyKlines(code, secid, { timeoutMs, fetchImpl }),
    fetchCapitalFlows(code, { timeoutMs, fetchImpl }),
    requestJson(
      `https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=8&page_index=1&ann_type=A&client_source=web&stock_list=${code}`,
      { timeoutMs, fetchImpl },
    ),
    requestJson(
      `https://datacenter.eastmoney.com/securities/api/data/v1/get?reportName=RPT_F10_FINANCE_MAINFINADATA&columns=APP_F10_MAINFINADATA&filter=${encodeURIComponent(`(SECUCODE="${code}.${market === 1 ? 'SH' : 'SZ'}")`)}&pageNumber=1&pageSize=1&sortTypes=-1&sortColumns=REPORT_DATE&source=HSF10&client=PC`,
      { timeoutMs, fetchImpl },
    ),
    fetchSnapshot(code, { timeoutMs, fetchImpl }),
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
  noteFailure('快照', snapshot)

  const klines = kline.status === 'fulfilled' ? kline.value.klines : [];
  const flows = flow.status === 'fulfilled' ? flow.value.flows : [];
  const sources = {
    klines: kline.status === 'fulfilled' ? kline.value.source : null,
    flows: flow.status === 'fulfilled' ? flow.value.source : null,
    snapshot: snapshot.status === 'fulfilled' ? snapshot.value.source ?? null : null,
  };
  if (kline.status === 'fulfilled' && kline.value.note !== undefined) errors.push(kline.value.note);
  if (snapshot.status === 'fulfilled' && (snapshot.value.industry === null || snapshot.value.industry === undefined)) {
    errors.push(`行业字段缺失（行情与行业表都没给，产业链对标回落大盘均值）`);
  }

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
      grossMargin: Number(report.XSMLL),
      eps: Number(report.EPSJB),
      netProfit: Number(report.PARENTNETPROFIT),
      deductProfit: Number(report.KCFJCXSYJLR),
      cashPerShare: Number(report.MGJYXJJE),
    }
    : null;

  const snapshotValue = snapshot.status === 'fulfilled' ? snapshot.value : null;
  return { klines, flows, anns, financial, snapshot: snapshotValue, errors, sources };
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

/** Tencent symbols for the same overseas tape; the fallback when Eastmoney is down. */
const GLOBAL_TENCENT = [
  { code: 'DJIA', symbol: 'usDJI', name: '道琼斯' },
  { code: 'NDX', symbol: 'usIXIC', name: '纳斯达克' },
  { code: 'SPX', symbol: 'usINX', name: '标普500' },
  { code: 'HSI', symbol: 'hkHSI', name: '恒生指数' },
  { code: 'N225', symbol: 'jpN225', name: '日经225' },
];

/** Decode a GBK Tencent reply into `{ symbol: fields[] }`. */
async function readTencentRows(symbols, { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`https://qt.gtimg.cn/q=${symbols.join(',')}`, {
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
    if (fields.length >= 33) rows.set(match[1], fields);
  }
  return rows;
}

async function fetchGlobalTencent(deps) {
  const rows = await readTencentRows(GLOBAL_TENCENT.map((item) => item.symbol), deps);
  const list = GLOBAL_TENCENT.map((meta) => {
    const fields = rows.get(meta.symbol);
    if (fields === undefined) return null;
    return {
      code: meta.code,
      name: String(fields[1] ?? '').trim() || meta.name,
      price: Number(fields[3]),
      changePct: Number(fields[32]),
    };
  }).filter((item) => item !== null && Number.isFinite(item.changePct));
  if (list.length === 0) throw new Error('腾讯外盘返回格式异常');
  return list;
}

export async function fetchGlobal(deps) {
  const { timeoutMs, fetchImpl } = deps;
  const failures = [];
  try {
    const payload = await requestJson(
      `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=${GLOBAL_SECIDS}&fields=f2,f3,f12,f14`,
      { timeoutMs, fetchImpl },
    );
    const diff = payload?.data?.diff;
    if (!Array.isArray(diff) || diff.length === 0) throw new Error('外盘返回格式异常');
    return diff.map((item) => ({
      code: String(item.f12 ?? ''),
      name: String(item.f14 ?? ''),
      price: Number(item.f2),
      changePct: Number(item.f3),
    }));
  } catch (primary) {
    failures.push(shortMessage(primary instanceof Error ? primary.message : primary));
  }
  try {
    return await fetchGlobalTencent({ timeoutMs, fetchImpl });
  } catch (error) {
    failures.push(shortMessage(error instanceof Error ? error.message : error));
  }
  throw new Error(`外盘两个接口都不可用：${failures.join(' / ')}`);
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
  const enrichmentTtl = Number.isFinite(options?.cacheTtlMs) ? Number(options.cacheTtlMs) : cacheTtlMs();
  // A scan can run outside the plugin (tests, scripts): make sure the disk layer
  // points at the same home as the ledger before the first read.
  if (enrichmentTtl > 0 && cacheDir() === null) configureCache({ dir: defaultCacheDir() });
  const settings = options?.settings ?? {};
  const fetchImpl = options?.fetchImpl ?? fetch;
  const now = Number.isFinite(options?.now) ? options.now : Date.now();
  const timeoutMs = Number.isFinite(settings.timeoutMs) ? settings.timeoutMs : DEFAULT_TIMEOUT_MS;
  const provider = settings.provider === 'tushare' ? 'tushare' : 'eastmoney';
  const deps = {
    timeoutMs,
    fetchImpl,
    now,
    tushare: provider === 'tushare'
      ? options?.tushare ?? createTushare({ token: settings.token ?? '', timeoutMs, fetchImpl })
      : null,
  };

  const { universe, counts, rankingErrors } = await loadUniverse(deps);
  if (universe.length === 0) {
    const detail = rankingErrors.length > 0 ? `${rankingErrors.join(' / ')}` : '榜单里没有主板标的';
    throw new Error(`候选池为空：${detail}`);
  }
  const pool = universe.slice(0, Number.isFinite(settings.maxCandidates) ? settings.maxCandidates : 40);
  const holdings = new Map();
  for (const position of Array.isArray(options?.holdings) ? options.holdings : []) {
    const code = typeof position?.code === 'string' ? position.code : '';
    const cost = Number(position?.price);
    if (code && Number.isFinite(cost) && cost > 0) holdings.set(code, cost);
  }
  const resultLimit = Number.isFinite(options?.limit) ? options.limit : (Number.isFinite(settings.limit) ? settings.limit : 10);

  const warnings = [];

  // A held stock must always reach the recommendation list, even when it is not a
  // top gainer / top-turnover name: those never enter the pool and would silently
  // vanish from the page. Append every missing position to the scan pool.
  const poolRows = [...pool];
  const pooled = new Set(poolRows.map((row) => row.code));
  for (const code of holdings.keys()) {
    if (pooled.has(code)) continue;
    pooled.add(code);
    const known = universe.find((row) => row.code === code);
    if (known !== undefined) {
      poolRows.push(known);
      continue;
    }
    try {
      poolRows.push(await fetchTencentQuoteRow(code, deps));
    } catch (error) {
      warnings.push(`${code} 持仓行情获取失败：${shortMessage(error instanceof Error ? error.message : error)}`);
    }
  }

  // 一只一只问快照既慢又容易被限流：整池先批量取一次，缺的再逐只兜底。
  const poolCodes = poolRows.map((row) => row.code);
  const [globalResult, snapshotCache, industryCache] = await Promise.all([
    fetchGlobal(deps).then((value) => ({ value, error: null })).catch((error) => ({
      value: null,
      error: error instanceof Error ? error.message : String(error),
    })),
    fetchSnapshotBatch(poolCodes, deps),
    // 行业表走的是另一台机器，跟快照并行拉，谁先到用谁，谁也不挡谁。
    fetchIndustryBatch(poolCodes, deps).catch(() => new Map()),
  ]);
  const global = globalResult.value;
  const globalError = globalResult.error;
  const enrichDeps = { ...deps, snapshotCache, industryCache };
  const globalScore = scoreGlobal({ indices: global ?? [] });
  const enriched = await mapLimit(poolRows, 4, async (row) => {
    let enrichment;
    try {
      enrichment = await through(`${provider}:enrich:${row.code}`, enrichmentTtl, () => (
        provider === 'eastmoney'
          ? fetchEastmoneyEnrichment(row.code, enrichDeps)
          : fetchTushareEnrichment(row.code, deps)
      ));
    } catch (error) {
      warnings.push(`${row.code} 扩展数据失败：${error instanceof Error ? error.message : String(error)}`);
      enrichment = { klines: [], flows: [], anns: [], financial: null, snapshot: null };
    }
    // 缓存里存的是整块扩展数据，行业字段是后来才补的：旧缓存不会自己带上
    // 行业，所以读出来之后再按本轮的行业表覆写一次，否则「缺行业」的旧结论
    // 会跟着缓存一直复读，直到 TTL 过期。
    if (enrichment?.snapshot !== null && enrichment?.snapshot !== undefined) {
      enrichment = { ...enrichment, snapshot: snapshotWithIndustry(row.code, enrichment.snapshot, enrichDeps) };
      if (Array.isArray(enrichment.errors)) {
        enrichment = {
          ...enrichment,
          errors: enrichment.errors.filter((message) => !/缺行业字段|行业字段缺失/.test(String(message))),
        };
      }
    }
    if (Array.isArray(enrichment.errors)) {
      for (const message of enrichment.errors) warnings.push(`${row.code} ${message}`);
    }
    return { row, enrichment };
  });

  // Weights come from the last Rank IC calibration; equal weights when the file is
  // missing or older than 30 days, and the report says which one was used.
  const calibration = await weightsFor(now);
  if (calibration.source === 'stale') {
    warnings.push(`因子权重已过期（${calibration.computed_at ?? '时间未知'}），本次按等权计算。可用 stock_calibrate 重新校准`);
  }
  const weights = resolveWeights(calibration.weights);
  const catalysts = enriched.map(({ enrichment }) => scoreCatalyst({ announcements: enrichment.anns, now }));
  const contexts = enriched.map(({ enrichment }) => ({
    bars: enrichment.klines,
    flows: enrichment.flows,
    financial: enrichment.financial,
    snapshot: enrichment.snapshot,
  }));
  // 估值分位要跟同批候选比，所以先把快照里的 PE/PB 收成一个池子。
  const valuationPool = contexts.map(({ snapshot }) => ({ pe: snapshot?.pe, pb: snapshot?.pb }));
  const crossSection = buildCrossSection(contexts);
  const scored = scoreCrossSection(crossSection, weights, catalysts.map((item) => item.events ?? []));
  const compositePercentiles = percentiles(scored.map((item) => item.composite));

  // 产业链对标：同一个行业只抓一次，抓不到就回落到大盘均值。
  const sectorScores = new Map();
  for (const { enrichment } of enriched) {
    const sector = peersForIndustry(enrichment?.snapshot?.industry);
    if (sector === null || sectorScores.has(sector.label)) continue;
    try {
      const moves = await fetchPeerMoves({ peers: sector.peers, fetchImpl, timeoutMs });
      const scored = scorePeerMoves(moves);
      if (scored !== null) sectorScores.set(sector.label, { label: sector.label, ...scored });
    } catch (error) {
      warnings.push(`${sector.label} 对标接口不可用：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const candidates = enriched.map(({ row, enrichment }, index) => {
    const catalyst = catalysts[index];
    const price = round(row.price);
    const heldCost = holdings.get(row.code);
    const held = heldCost !== undefined;
    const heldPnlPct = held && heldCost > 0 ? round(((price - heldCost) / heldCost) * 100, 2) : 0;
    const structure = readStructure(enrichment.klines);
    const ladder = buildLadder(price, structure);
    const levels = ladder.levels;
    const signals = readSignals({ klines: enrichment.klines, flows: enrichment.flows, ret5: structure.ret5 });
    const sector = peersForIndustry(enrichment?.snapshot?.industry);
    const stopPlanLike = { stop: held ? round(heldCost * 0.93) : levels.stop };
    const position = held
      ? { price: heldCost, quantity: 0, last_price: price, pnl: 0, pnl_pct: heldPnlPct }
      : null;
    const explained = describeFactors(contexts[index], crossSection, index, weights);
    // 绝对分：资金/趋势走与详情页同一套阈值函数（0/1/2），业绩直接读财报，
    // 这样同一只票在「推荐」和「持仓详情」里不会出现两个分数。
    const capitalRule = scoreCapital({
      netInflows: enrichment.flows.map((bar) => bar.netAmount),
      amounts: enrichment.klines.slice(-5).map((bar) => bar.amount),
    });
    const trendRule = scoreTrend({ klines: enrichment.klines });
    const performanceRule = scorePerformance(enrichment.financial);
    // 业绩不只看增速：再叠一层池内估值分位，并对依赖非经常性损益的利润打折。
    const valuation = valuationScore(enrichment.snapshot, valuationPool);
    const ratio = deductRatio(enrichment.financial);
    const blended = blendPerformance({ base: performanceRule.score, valuation, ratio });
    const scores = {
      capital: capitalRule.score,
      trend: trendRule.score,
      catalyst: catalyst.score,
      performance: blended.score,
      global: sector !== null && sectorScores.has(sector.label) ? sectorScores.get(sector.label).score : globalScore.score,
    };
    // 分数绝对化：五种绝对口径各 0–2、按 DIMENSION_WEIGHTS 加权成 0–10。
    // 横截面因子只在 ±0.5 内微调——z 是池内相对量，均值恒为 0，直接拿它定分
    // 会让「池子越小、后半段越必然低于 5 分」，那样的阈值按定义就不可跨日比。
    const compositeZ = Number.isFinite(scored[index].composite) ? scored[index].composite : 0;
    const relativeHeat = round(Math.min(100, Math.max(0, compositePercentiles[index] * 100)), 1);
    const penalties = [];
    const absoluteScore = weightedScore(scores);
    const zTilt = round(Math.min(0.5, Math.max(-0.5, 0.5 * compositeZ)), 2);
    let total = round(Math.min(10, Math.max(0, absoluteScore + zTilt)), 1);
    if (zTilt !== 0) penalties.push(`横截面因子微调 ${zTilt > 0 ? '+' : ''}${zTilt}`);
    if (scores.global === 0) {
      total = round(total - 1, 2);
      penalties.push('外盘弱势 −1');
    }
    if (catalyst.veto === true && total > VETO_CEILING) {
      total = VETO_CEILING;
      penalties.push('近 14 天有减持/问询/解禁公告，封顶 5 分');
    }
    // Structure and flow checks: a chart can be strong and still be a bad entry.
    if (Number.isFinite(structure.ret20) && structure.ret20 > 40) {
      total = round(total - 0.5, 2);
      penalties.push(`20 日涨幅 ${round(structure.ret20)}%，短期过热 −0.5`);
    }
    if (Number.isFinite(structure.ma60) && price < structure.ma60) {
      total = round(total - 0.3, 2);
      penalties.push(`未站上 60 日线（${round(structure.ma60)}）−0.3`);
    }
    if (Number.isFinite(structure.volRatio5) && structure.volRatio5 < 0.8
      && Number.isFinite(structure.ret20) && structure.ret20 > 0) {
      total = round(total - 0.3, 2);
      penalties.push(`上涨缩量（量比 ${structure.volRatio5}）−0.3`);
    }
    // Money and tape disagreeing with the price is a discount, not a detail.
    for (const warning of signals.warnings.slice(0, 2)) {
      total = round(total - 0.4, 2);
      penalties.push(`${warning} −0.4`);
    }
    total = round(Math.max(0, total), 1);
    const evidence = {
      capital: explain(explained.capital),
      trend: explain(explained.trend),
      performance: [
        explain(
          [...explained.value, ...explained.quality, ...explained.growth]
            .sort((left, right) => Math.abs(right.contribution) - Math.abs(left.contribution)),
        ),
        blended.note,
        Number.isFinite(valuation) ? `池内估值分 ${valuation}/2` : null,
      ].filter(Boolean).join('，'),
      volatility: explain(explained.volatility),
    };
    // 理由必须跟分数同源：分数来自 capitalRule / trendRule，理由就不能再抄因子模型的文案，
    // 否则会出现「趋势给满分、理由却写着距高点 −45%」这种自相矛盾的行。
    const reasons = {
      capital: `${capitalRule.reason}${signals.capital.available ? `；${signals.capital.note}` : ''}`,
      trend: trendRule.reason,
      catalyst: catalyst.reason,
      performance: `${performanceRule.reason}${blended.note ? `；${blended.note}` : ''}`,
      global: sector !== null && sectorScores.has(sector.label) ? sectorScores.get(sector.label).reason : globalScore.reason,
    };
    // Empty-position candidates are graded by the tier table; holders keep the
    // position rules (stop / reduce / close), which need cost and P&L.
    const rejection = rejectionFor({ name: row.name, structure, amount: Number(row.amount ?? 0), held });
    let tier = position === null
      ? tierFor({ total, scores, levels, vetoed: catalyst.veto === true })
      : null;
    // One rule table for the whole plugin: the badge in the table and the
    // verdict inside the detail panel can never disagree.
    // 状态机：不写库也能复盘——每一行都带一个可判定的阶段与它的依据。
    const statusOf = (() => {
      if (held) {
        if (price <= stopPlanLike.stop) return '已止损';
        if (heldPnlPct >= 10) return '已止盈';
        return '持仓中';
      }
      if (price <= levels.trial) return '已回踩';
      if (price >= levels.reduce) return '已突破';
      return '待触发';
    })();
    // 数据存疑（走了备源或抓取失败）的票不进建仓档：宁可少给一个建议，也不拿错数据建仓。
    // 走备源只是提示；真的缺日线（拿不到趋势）才算数据存疑。
    const dataQuality = (Array.isArray(enrichment.klines) ? enrichment.klines.length : 0) < 21 ? '存疑' : '正常';
    if (tier !== null && dataQuality === '存疑' && tier.action === 'open') {
      tier = {
        ...tier,
        action: 'wait',
        label: '观察待回踩',
        confidence: Math.min(tier.confidence, 0.5),
        trigger: `本次数据源降级（${enrichment.errors[0]}），补抓成功后再按建仓档执行；现价回踩 ${levels.trial.toFixed(2)} 且不破 ${levels.add2.toFixed(2)} 再评估。`,
      };
    }
    const verdict = tier !== null
      ? { ...tier, reasons: [reasons.trend, reasons.capital], risks: [`跌破 ${levels.stop.toFixed(2)} 就按纪律离场`] }
      : decideAction({
        scores,
        reasons,
        total,
        price,
        changePct: theChangePct(row),
        levels,
        position,
      });
    return {
      code: row.code,
      name: row.name,
      price,
      open: Number.isFinite(row.open) && row.open > 0 ? round(row.open) : null,
      change_pct: round(row.changePct),
      turnover_rate: round(row.turnoverRate ?? enrichment.snapshot?.turnoverRate),
      amount: round(row.amount, 0),
      pe: round(row.pe),
      industry: enrichment.snapshot?.industry ?? null,
      score_total: total,
      relative_heat: relativeHeat,
      scores,
      composite_z: round(scored[index].composite, 3),
      weighted_score: weightedScore(scores),
      penalties,
      drag: catalyst.veto === true,
      tier: verdict.action,
      trigger: verdict.trigger ?? '',
      reasons,
      evidence,
      events: catalyst.events ?? [],
      levels,
      level_anchors: ladder.anchors,
      atr_pct: structure.atrPct,
      sizing: sizingFor(held ? 'hold' : verdict.action),
      distance_note: ladder.sanity.note,
      distance_code: ladder.sanity.code,
      volume_note: signals.volume.note,
      signals: signals.warnings,
      status: statusOf,
      data_quality: dataQuality,
      global_source: sector !== null && sectorScores.has(sector.label) ? `产业链：${sector.label}` : '大盘均值',
      rejected: rejection,
      held,
      held_cost: held ? round(heldCost, 4) : 0,
      held_pnl_pct: heldPnlPct,
      action: verdict.action,
      action_label: ACTIONS[verdict.action]?.label ?? verdict.action,
      action_tone: ACTIONS[verdict.action]?.tone ?? 'secondary',
      action_confidence: verdict.confidence,
      action_reason: verdict.oneLiner,
      detail: describeCandidate({
        scores,
        reasons,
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

  // 复盘留痕：只记建仓档，写失败不能影响扫描结果。
  try {
    await recordScan(candidates, { now });
  } catch (error) {
    warnings.push(`复盘留痕写入失败：${error instanceof Error ? error.message : String(error)}`);
  }

  // 状态机落库：给每行标出与上一次快照相比的变化，再写今天的快照。
  const snapshotted = await annotateAndSave(candidates, { now });
  if (snapshotted.saved === false) warnings.push(`推荐快照写入失败：${snapshotted.error}`);
  const withChanges = snapshotted.rows;

  const excludedCodes = counts.excludedCodes ?? [];
  const excludedCount = (pattern) => excludedCodes.filter((code) => pattern.test(code)).length;

  const excludeHeld = options?.excludeHeld === true;
  // Below 5 a candidate is noise: drop it, unless we hold it — then the row is a
  // 清仓 signal the user needs to see.
  const lowScore = withChanges.filter((candidate) => candidate.held !== true && candidate.score_total < LOW_SCORE_FLOOR);
  const rejectedRows = withChanges.filter((candidate) => candidate.rejected !== null && candidate.rejected !== undefined);
  const visible = withChanges.filter((candidate) => isMainBoard(candidate.code)
    && (candidate.rejected === null || candidate.rejected === undefined)
    && (candidate.held === true || candidate.score_total >= LOW_SCORE_FLOOR)
    && (excludeHeld ? candidate.held !== true : true));
  const dropped = withChanges.filter((candidate) => candidate.held === true).length;
  const byScore = (left, right) => right.score_total - left.score_total || (right.amount ?? 0) - (left.amount ?? 0);
  // Positions fill the first slots, so a low score or a crowded list can never
  // hide a held stock; the rest of the list takes what is left.
  const rankedHeld = visible.filter((candidate) => candidate.held === true).sort(byScore).slice(0, resultLimit);
  const rankedRest = visible.filter((candidate) => candidate.held !== true).sort(byScore);
  const ranked = [
    ...rankedHeld,
    ...rankedRest.slice(0, Math.max(0, resultLimit - rankedHeld.length)),
  ].sort(byScore);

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
      scored: poolRows.length,
      returned: ranked.length,
      held_hidden: excludeHeld ? dropped : 0,
      filtered_out: counts.universe - counts.mainBoard,
      low_score: lowScore.length,
      rejected_universe: rejectedRows.length,
      rejected_reasons: rejectedRows.reduce((acc, row) => { acc[row.rejected] = (acc[row.rejected] ?? 0) + 1; return acc; }, {}),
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
    factor_weights: {
      source: calibration.source,
      computed_at: calibration.computed_at,
      weights,
      note: 'source=calibrated 表示权重来自历史 Rank IC/ICIR；equal 表示尚未校准或已过期',
    },
    candidates: ranked,
    exclude_held: excludeHeld,
    warnings: warnings.slice(0, 12),
    scoring: {
      method: '绝对五维规则分加权成 0–10；横截面因子（MAD 去极值 → 行业 + 市值中性化 → Z-score → 加权合成）只做 ±0.5 微调',
      dimensions: [
        'trend 趋势（20/60 日涨幅、均线排列、距 52 周高点）',
        'value 估值（PE、PB 倒数）',
        'quality 质量（ROE、毛利率、现金流含量）',
        'growth 成长（营收与净利同比）',
        'capital 资金（5 日主力净流入占比、换手率、成交额）',
        'volatility 波动（ATR、振幅，越低越好）',
      ],
      range: 'score_total 0-10：趋势 0.30、资金 0.25、业绩 0.20、催化 0.15、外盘 0.10（各维度 0-2 的绝对分，加权后 ×5，再叠加 ±0.5 的横截面因子微调）',
      weights: DIMENSION_WEIGHTS,
      vetoes: [
        '外盘弱势（0 分）扣 1 分',
        '近 30 天有减持/问询/解禁公告：评分封顶 5 分',
        '催化分级：回购、业绩预告（预增/预盈/扭亏/业绩快报）记满分，普通公告与互动易回复最多 1 分',
      ],
      tiers: [
        '≥8 且资金 ≥1、外盘不为 0：可建仓',
        '6.5–7.9：观察待回踩，必须给试仓价的触发条件',
        '5–6.4：弱观察，不挂买单',
        '<5：剔除，不进入列表',
      ],
      notes: [
        '行业与市值中性化后比较，避免选出来全是同一板块',
        '权重可用 stock_calibrate 按历史 Rank IC/ICIR 校准，超过 30 天自动回落等权',
        '事件读近 30 天公告：回购（已进展/实施才算）、业绩预告是强催化；中标/增持/调研等普通催化最多 1 分；减持/解禁/问询进风险清单',
      ],
    },
    disclaimer: '评分是把公开数据压成便于排序的分数，不是投资建议。',
  };
}

/**
 * Sample the live universe, pull history for each pick and calibrate the weight
 * table from Rank IC. Daily bars are the only inputs a calibration can use, so
 * the fundamental factors are carried over with the average weight.
 *
 * @param {object} options
 * @param {object} options.settings resolved settings (timeouts, provider)
 * @param {number} [options.sample] how many codes to pull, clamped to 20–80
 * @param {number} [options.horizon] forward window, clamped to 3–20 days
 * @param {number} [options.windows] how many windows to sample, clamped to 4–20
 */
export async function calibrateFromUniverse(options = {}) {
  const settings = options.settings ?? {};
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const timeoutMs = Number.isFinite(settings.timeoutMs) ? settings.timeoutMs : DEFAULT_TIMEOUT_MS;
  const deps = { timeoutMs, fetchImpl, now, tushare: null, bars: 250 };

  const sample = Math.min(80, Math.max(20, Number.isFinite(options.sample) ? Math.trunc(options.sample) : 60));
  const horizon = Math.min(20, Math.max(3, Number.isFinite(options.horizon) ? Math.trunc(options.horizon) : 5));
  const windows = Math.min(20, Math.max(4, Number.isFinite(options.windows) ? Math.trunc(options.windows) : 10));

  const { universe } = await loadUniverse(deps);
  const picks = universe.filter((row) => isMainBoard(row.code)).slice(0, sample);
  const failures = [];
  const series = (await mapLimit(picks, 4, async (row) => {
    const market = /^(600|601|603|605|688|689)/.test(row.code) ? 1 : 0;
    try {
      const result = await fetchDailyKlines(row.code, `${market}.${row.code}`, deps);
      return { code: row.code, bars: Array.isArray(result.klines) ? result.klines : [] };
    } catch (error) {
      failures.push(`${row.code}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 120));
      return null;
    }
  })).filter((item) => item !== null && item.bars.length >= 120);

  if (series.length < 10) {
    throw new Error(`可用的历史样本只有 ${series.length} 只（需要至少 10 只、每只 120 根以上日线），本次不校准`);
  }

  const result = calibrate({ series, horizon, windows, now });
  return {
    ...result,
    universe: universe.length,
    sampled: picks.length,
    usable: series.length,
    failures: failures.slice(0, 6),
  };
}
