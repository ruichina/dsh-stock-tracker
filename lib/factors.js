/**
 * 横截面因子引擎。
 *
 * 一档的「五维主观打分」换成可验证的因子：
 *   原始值 → 去极值（MAD）→ 行业 + 市值中性化 → 标准化（Z-score）→ 方向统一 → 加权合成
 * 权重默认等权；`calibrate()` 用历史 Rank IC / ICIR 校准价格类因子的权重。
 *
 * 设计约定：每个因子只负责给出一个原始数（原始单位），中性化与标准化由
 * `buildCrossSection()` 统一处理，所以新增因子只需要在 FACTORS 里加一行。
 */

const EPS = 1e-9;

export const DIMENSIONS = ['trend', 'value', 'quality', 'growth', 'capital', 'volatility'];

function numbers(values) {
  return values.filter((value) => Number.isFinite(value));
}

function average(values) {
  const list = numbers(values);
  if (list.length === 0) return Number.NaN;
  return list.reduce((sum, value) => sum + value, 0) / list.length;
}

function standardDeviation(values) {
  const list = numbers(values);
  if (list.length < 2) return 0;
  const mean = average(list);
  return Math.sqrt(list.reduce((sum, value) => sum + (value - mean) ** 2, 0) / list.length);
}

/** Sorted-copy quantile; `quantile` expects an ascending array. */
export function quantile(sorted, q) {
  if (sorted.length === 0) return Number.NaN;
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

/** MAD winsorisation: clamp to median ± k × 1.4826 × MAD. */
export function winsorize(values, k = 3) {
  const list = numbers(values).sort((left, right) => left - right);
  if (list.length < 4) return values.slice();
  const median = quantile(list, 0.5);
  const deviations = list.map((value) => Math.abs(value - median)).sort((left, right) => left - right);
  const mad = quantile(deviations, 0.5) || EPS;
  const lower = median - k * 1.4826 * mad;
  const upper = median + k * 1.4826 * mad;
  return values.map((value) => (Number.isFinite(value) ? Math.min(upper, Math.max(lower, value)) : value));
}

/** Population Z-score; non-finite entries become 0 (neutral). */
export function zscore(values) {
  const mean = average(values);
  const sd = standardDeviation(values);
  if (!Number.isFinite(mean) || sd <= 0) return values.map(() => 0);
  return values.map((value) => (Number.isFinite(value) ? (value - mean) / sd : 0));
}

/**
 * Remove industry and size effects: subtract the industry mean, then regress the
 * remainder on log(market cap) and subtract the fitted line. Industry dummies are
 * approximated by per-group demeaning, which is stable when a group has few members.
 */
export function neutralize(values, industries = [], marketCaps = []) {
  const groups = new Map();
  values.forEach((value, index) => {
    if (!Number.isFinite(value)) return;
    const group = industries[index] ?? 'unknown';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(value);
  });
  const groupMeans = new Map();
  for (const [group, list] of groups) groupMeans.set(group, average(list));

  const residual = values.map((value, index) => (
    Number.isFinite(value) ? value - (groupMeans.get(industries[index] ?? 'unknown') ?? 0) : Number.NaN
  ));

  const pairs = [];
  residual.forEach((value, index) => {
    const cap = Number(marketCaps[index]);
    if (Number.isFinite(value) && Number.isFinite(cap) && cap > 0) pairs.push([Math.log(cap), value]);
  });
  if (pairs.length < 8) return residual;

  const xs = pairs.map(([x]) => x);
  const ys = pairs.map(([, y]) => y);
  const meanX = average(xs);
  const meanY = average(ys);
  let covariance = 0;
  let variance = 0;
  for (let index = 0; index < pairs.length; index += 1) {
    covariance += (xs[index] - meanX) * (ys[index] - meanY);
    variance += (xs[index] - meanX) ** 2;
  }
  if (variance <= EPS) return residual;
  const slope = covariance / variance;
  const intercept = meanY - slope * meanX;
  return residual.map((value, index) => {
    const cap = Number(marketCaps[index]);
    if (!Number.isFinite(value) || !Number.isFinite(cap) || cap <= 0) return value;
    return value - (intercept + slope * Math.log(cap));
  });
}

/* ---------------------------------------------------------------- bar helpers */

function closes(bars) {
  return bars.map((bar) => Number(bar?.close)).filter((value) => Number.isFinite(value));
}

function returnPct(bars, days) {
  const list = closes(bars);
  if (list.length < days + 1) return Number.NaN;
  const last = list[list.length - 1];
  const base = list[list.length - 1 - days];
  return base > 0 ? (last / base - 1) * 100 : Number.NaN;
}

function sma(bars, days) {
  const list = closes(bars);
  if (list.length < days) return Number.NaN;
  return average(list.slice(-days));
}

function atrPct(bars, days = 14) {
  const rows = bars.filter((bar) => Number.isFinite(Number(bar?.high)) && Number.isFinite(Number(bar?.low)) && Number.isFinite(Number(bar?.close)));
  if (rows.length < days + 1) return Number.NaN;
  let sum = 0;
  for (let index = rows.length - days; index < rows.length; index += 1) {
    const high = Number(rows[index].high);
    const low = Number(rows[index].low);
    const previous = Number(rows[index - 1].close);
    sum += Math.max(high - low, Math.abs(high - previous), Math.abs(low - previous));
  }
  const close = Number(rows[rows.length - 1].close);
  return close > 0 ? (sum / days / close) * 100 : Number.NaN;
}

function amplitudePct(bars, days = 5) {
  const rows = bars.slice(-days).filter((bar) => Number.isFinite(Number(bar?.high)) && Number.isFinite(Number(bar?.low)) && Number(bar?.close) > 0);
  if (rows.length < 2) return Number.NaN;
  return average(rows.map((bar) => ((Number(bar.high) - Number(bar.low)) / Number(bar.close)) * 100));
}

function distanceToHighPct(bars, days = 250) {
  const list = closes(bars).slice(-days);
  if (list.length < 20) return Number.NaN;
  const high = Math.max(...list);
  const last = list[list.length - 1];
  return high > 0 ? (last / high - 1) * 100 : Number.NaN;
}

function meanAmount(bars, days = 20) {
  const list = bars.slice(-days).map((bar) => Number(bar?.amount)).filter((value) => Number.isFinite(value) && value > 0);
  return list.length === 0 ? Number.NaN : Math.log10(average(list));
}

function pipelineRatio(flows, bars, days = 5) {
  const inflow = flows.slice(-days).map((bar) => Number(bar?.netAmount)).filter((value) => Number.isFinite(value));
  const amounts = bars.slice(-days).map((bar) => Number(bar?.amount)).filter((value) => Number.isFinite(value) && value > 0);
  if (inflow.length === 0 || amounts.length === 0) return Number.NaN;
  const total = amounts.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return Number.NaN;
  return (inflow.reduce((sum, value) => sum + value, 0) / total) * 100;
}

/* -------------------------------------------------------------------- factors */

/**
 * @typedef {object} FactorContext
 * @property {Array} [bars] daily klines, ascending
 * @property {object} [financial] F10 snapshot
 * @property {Array} [flows] main-capital flows
 * @property {object} [snapshot] { pe, pb, turnoverRate, marketCap, industry }
 */

/**
 * direction: 1 means "bigger is better", -1 means "smaller is better".
 * needs: 'bars' factors can be calibrated from history; the rest are fundamental.
 */
export const FACTORS = [
  {
    id: 'ret20', label: '20 日涨幅', dim: 'trend', direction: 1, needs: 'bars',
    compute: ({ bars }) => returnPct(bars ?? [], 20),
    format: (value) => `${value.toFixed(2)}%`,
  },
  {
    id: 'ret60', label: '60 日涨幅', dim: 'trend', direction: 1, needs: 'bars',
    compute: ({ bars }) => returnPct(bars ?? [], 60),
    format: (value) => `${value.toFixed(2)}%`,
  },
  {
    id: 'maAlign', label: '均线多头排列', dim: 'trend', direction: 1, needs: 'bars',
    compute: ({ bars }) => {
      const list = closes(bars ?? []);
      if (list.length < 21) return Number.NaN;
      const last = list[list.length - 1];
      const ma5 = average(list.slice(-5));
      const ma20 = average(list.slice(-20));
      return last > ma20 && ma5 > ma20 ? 1 : 0;
    },
    format: (value) => (value >= 1 ? '满足' : '不满足'),
  },
  {
    id: 'distHigh', label: '距 52 周高点', dim: 'trend', direction: 1, needs: 'bars',
    compute: ({ bars }) => distanceToHighPct(bars ?? []),
    format: (value) => `${value.toFixed(2)}%`,
  },
  {
    id: 'earningsYield', label: 'PE 倒数', dim: 'value', direction: 1, needs: 'snapshot',
    compute: ({ snapshot }) => (Number(snapshot?.pe) > 0 ? 1 / Number(snapshot.pe) : Number.NaN),
    format: (value) => `${value.toFixed(4)}`,
  },
  {
    id: 'bookYield', label: 'PB 倒数', dim: 'value', direction: 1, needs: 'snapshot',
    compute: ({ snapshot }) => (Number(snapshot?.pb) > 0 ? 1 / Number(snapshot.pb) : Number.NaN),
    format: (value) => `${value.toFixed(4)}`,
  },
  {
    id: 'roe', label: 'ROE', dim: 'quality', direction: 1, needs: 'financial',
    compute: ({ financial }) => Number(financial?.roe),
    format: (value) => `${value.toFixed(2)}%`,
  },
  {
    id: 'grossMargin', label: '毛利率', dim: 'quality', direction: 1, needs: 'financial',
    compute: ({ financial }) => Number(financial?.grossMargin),
    format: (value) => `${value.toFixed(2)}%`,
  },
  {
    id: 'cashQuality', label: '经营现金流/每股收益', dim: 'quality', direction: 1, needs: 'financial',
    compute: ({ financial }) => {
      const eps = Number(financial?.eps);
      const cash = Number(financial?.cashPerShare);
      if (!Number.isFinite(eps) || !Number.isFinite(cash) || eps === 0) return Number.NaN;
      return cash / eps;
    },
    format: (value) => `${value.toFixed(2)} 倍`,
  },
  {
    id: 'revenueYoy', label: '营收同比', dim: 'growth', direction: 1, needs: 'financial',
    compute: ({ financial }) => Number(financial?.revenueYoy),
    format: (value) => `${value.toFixed(2)}%`,
  },
  {
    id: 'profitYoy', label: '净利同比', dim: 'growth', direction: 1, needs: 'financial',
    compute: ({ financial }) => Number(financial?.profitYoy),
    format: (value) => `${value.toFixed(2)}%`,
  },
  {
    id: 'flowRatio', label: '5 日主力净流入占成交额', dim: 'capital', direction: 1, needs: 'flows',
    compute: ({ flows, bars }) => pipelineRatio(flows ?? [], bars ?? []),
    format: (value) => `${value.toFixed(2)}%`,
  },
  {
    id: 'turnoverRate', label: '换手率', dim: 'capital', direction: 1, needs: 'snapshot',
    compute: ({ snapshot }) => Number(snapshot?.turnoverRate),
    format: (value) => `${value.toFixed(2)}%`,
  },
  {
    id: 'liquidity', label: '20 日成交额（对数）', dim: 'capital', direction: 1, needs: 'bars',
    compute: ({ bars }) => meanAmount(bars ?? []),
    format: (value) => `${(10 ** value / 1e8).toFixed(2)} 亿`,
  },
  {
    id: 'atr', label: 'ATR（14 日，%）', dim: 'volatility', direction: -1, needs: 'bars',
    compute: ({ bars }) => atrPct(bars ?? []),
    format: (value) => `${value.toFixed(2)}%`,
  },
  {
    id: 'amplitude', label: '5 日平均振幅', dim: 'volatility', direction: -1, needs: 'bars',
    compute: ({ bars }) => amplitudePct(bars ?? []),
    format: (value) => `${value.toFixed(2)}%`,
  },
];

export const FACTOR_BY_ID = new Map(FACTORS.map((factor) => [factor.id, factor]));

/** Raw factor values for one candidate. */
export function rawValues(context) {
  const values = {};
  for (const factor of FACTORS) {
    let value = Number.NaN;
    try {
      value = Number(factor.compute(context ?? {}));
    } catch {
      value = Number.NaN;
    }
    values[factor.id] = Number.isFinite(value) ? value : null;
  }
  return values;
}

/**
 * Build the cross-section: winsorise, neutralise, standardise and orient every
 * factor column. Returns raw values (for reasons) and Z-scores (for scoring).
 *
 * @param {FactorContext[]} contexts
 */
export function buildCrossSection(contexts) {
  const raws = contexts.map((context) => rawValues(context));
  const industries = contexts.map((context) => context?.snapshot?.industry ?? 'unknown');
  const caps = contexts.map((context) => Number(context?.snapshot?.marketCap));
  const z = {};
  for (const factor of FACTORS) {
    const column = raws.map((values) => (Number.isFinite(values[factor.id]) ? values[factor.id] : Number.NaN));
    const oriented = zscore(neutralize(winsorize(column), industries, caps))
      .map((value) => (factor.direction === -1 ? -value : value));
    z[factor.id] = oriented;
  }
  return { raws, z };
}

/** Percentile (0..1) of each value inside its own column; ties share the average rank. */
export function percentiles(values) {
  const sorted = values.map((value, index) => ({ value, index }))
    .filter((item) => Number.isFinite(item.value))
    .sort((left, right) => left.value - right.value);
  const ranks = new Array(values.length).fill(0.5);
  let index = 0;
  while (index < sorted.length) {
    let end = index;
    while (end + 1 < sorted.length && sorted[end + 1].value === sorted[index].value) end += 1;
    const rank = sorted.length === 1 ? 0.5 : ((index + end) / 2) / (sorted.length - 1);
    for (let cursor = index; cursor <= end; cursor += 1) ranks[sorted[cursor].index] = rank;
    index = end + 1;
  }
  return ranks;
}

export function defaultWeights() {
  const weights = {};
  for (const factor of FACTORS) weights[factor.id] = 1;
  return weights;
}

/** Replace non-finite weights with the default and drop unknown ids. */
export function resolveWeights(weights) {
  const resolved = defaultWeights();
  if (weights === null || typeof weights !== 'object') return resolved;
  for (const [id, value] of Object.entries(weights)) {
    if (!FACTOR_BY_ID.has(id)) continue;
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric >= 0) resolved[id] = numeric;
  }
  return resolved;
}

/**
 * Weighted composite of the oriented Z-scores, expressed as a 0–10 percentile
 * score so the tool keeps returning the same 0–10 scale.
 */
export function scoreCrossSection(crossSection, weights, events = []) {
  const resolved = resolveWeights(weights);
  const composites = crossSection.z.ret20.map((_, index) => {
    let total = 0;
    let weightSum = 0;
    for (const factor of FACTORS) {
      const weight = resolved[factor.id] ?? 0;
      if (weight === 0) continue;
      total += weight * (crossSection.z[factor.id][index] ?? 0);
      weightSum += weight;
    }
    // Weight-average keeps the composite on the same scale as one Z-score.
    return weightSum > 0 ? total / weightSum : 0;
  });
  const compositePercentiles = percentiles(composites);

  return composites.map((composite, index) => {
    const dims = {};
    for (const dim of DIMENSIONS) {
      let sum = 0;
      let weightSum = 0;
      for (const factor of FACTORS) {
        if (factor.dim !== dim) continue;
        const weight = resolved[factor.id] ?? 0;
        if (weight === 0) continue;
        sum += weight * (crossSection.z[factor.id][index] ?? 0);
        weightSum += weight;
      }
      dims[dim] = weightSum > 0 ? sum / weightSum : 0;
    }
    return {
      composite,
      scoreTotal: Math.round(compositePercentiles[index] * 10 * 10) / 10,
      dims,
      events: Array.isArray(events[index]) ? events[index] : [],
    };
  });
}

/** Explain one row: top contributing factors per dimension, in plain text. */
export function describeFactors(context, crossSection, index, weights) {
  const resolved = resolveWeights(weights);
  const raw = crossSection.raws[index] ?? {};
  const z = crossSection.z;
  const out = { trend: [], value: [], quality: [], growth: [], capital: [], volatility: [] };
  for (const factor of FACTORS) {
    const value = raw[factor.id];
    if (value === null || value === undefined) continue;
    const contribution = (resolved[factor.id] ?? 0) * (z[factor.id]?.[index] ?? 0);
    out[factor.dim].push({
      id: factor.id,
      label: factor.label,
      value: Number(value),
      text: factor.format ? factor.format(Number(value)) : String(value),
      contribution: Math.round(contribution * 100) / 100,
    });
  }
  for (const dim of DIMENSIONS) {
    out[dim].sort((left, right) => Math.abs(right.contribution) - Math.abs(left.contribution));
  }
  return out;
}

/* ------------------------------------------------------- Rank IC calibration */

function ranksOf(values) {
  return percentiles(values.map((value) => value));
}

function pearson(left, right) {
  const xs = numbers(left);
  const ys = numbers(right);
  const size = Math.min(xs.length, ys.length);
  if (size < 5) return null;
  const meanX = average(xs.slice(0, size));
  const meanY = average(ys.slice(0, size));
  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  for (let index = 0; index < size; index += 1) {
    const dx = xs[index] - meanX;
    const dy = ys[index] - meanY;
    covariance += dx * dy;
    varianceX += dx * dx;
    varianceY += dy * dy;
  }
  if (varianceX <= EPS || varianceY <= EPS) return null;
  return covariance / Math.sqrt(varianceX * varianceY);
}

/** Spearman Rank IC between one factor column and forward returns. */
export function rankIC(values, forward) {
  const pairs = [];
  values.forEach((value, index) => {
    if (Number.isFinite(value) && Number.isFinite(forward[index])) pairs.push([value, forward[index]]);
  });
  if (pairs.length < 8) return null;
  const xs = pairs.map(([value]) => value);
  const ys = pairs.map(([, value]) => value);
  const ranksX = ranksOf(xs);
  const ranksY = ranksOf(ys);
  return pearson(ranksX, ranksY);
}

/**
 * Calibrate weights for bar-based factors with rolling Rank IC.
 *
 * @param {object} input
 * @param {Array<{code: string, bars: Array}>} input.series
 * @param {number} [input.horizon] forward window in trading days
 * @param {number} [input.windows] how many non-overlapping windows to sample
 */
export function calibrate({ series, horizon = 5, windows = 10, now = Date.now() }) {
  const barFactors = FACTORS.filter((factor) => factor.needs === 'bars');
  const icRows = [];
  for (let window = 1; window <= windows; window += 1) {
    const forward = [];
    const columns = new Map(barFactors.map((factor) => [factor.id, []]));
    for (const { bars } of series) {
      if (!Array.isArray(bars)) continue;
      const end = bars.length - window * horizon;
      if (end < 30) continue;
      const slice = bars.slice(0, end);
      const base = Number(bars[end - 1]?.close);
      const future = Number(bars[end + horizon - 1]?.close);
      if (!Number.isFinite(base) || !Number.isFinite(future) || base <= 0) continue;
      for (const factor of barFactors) {
        const value = Number(factor.compute({ bars: slice }));
        columns.get(factor.id).push(Number.isFinite(value) ? value : Number.NaN);
      }
      forward.push((future / base - 1) * 100);
    }
    if (forward.length < 8) continue;
    const row = {};
    for (const factor of barFactors) row[factor.id] = rankIC(columns.get(factor.id), forward);
    row.__sample = forward.length;
    icRows.push(row);
  }

  const factors = {};
  const weights = {};
  for (const factor of FACTORS) {
    if (factor.needs !== 'bars') {
      factors[factor.id] = { ic_mean: null, ic_std: null, icir: null, calibrated: false };
      weights[factor.id] = 1;
      continue;
    }
    const values = icRows.map((row) => row[factor.id]).filter((value) => Number.isFinite(value));
    const mean = values.length > 0 ? average(values) : null;
    const sd = values.length > 1 ? standardDeviation(values) : null;
    const icir = mean !== null && sd !== null && sd > EPS ? mean / sd : null;
    // A "lower is better" factor is inverted during scoring, so its IC has to be
    // inverted too — otherwise a factor that works exactly as intended lands on
    // a negative IC and gets a zero weight.
    const oriented = icir === null ? null : icir * (factor.direction === -1 ? -1 : 1);
    factors[factor.id] = {
      ic_mean: mean === null ? null : Math.round(mean * 1000) / 1000,
      ic_std: sd === null ? 0 : Math.round(sd * 1000) / 1000,
      icir: icir === null ? null : Math.round(icir * 1000) / 1000,
      icir_oriented: oriented === null ? null : Math.round(oriented * 1000) / 1000,
      direction: factor.direction,
      calibrated: mean !== null,
    };
    weights[factor.id] = oriented !== null && oriented > 0 ? oriented : 0;
  }

  const calibratedSum = FACTORS.reduce((sum, factor) => sum + (factor.needs === 'bars' ? weights[factor.id] : 0), 0);
  const positive = Object.values(weights).filter((value) => value > 0);
  const fallback = positive.length > 0 ? average(positive) : 1;
  for (const factor of FACTORS) {
    if (factor.needs === 'bars') {
      weights[factor.id] = calibratedSum > 0 ? Math.round((weights[factor.id] / calibratedSum) * FACTORS.filter((item) => item.needs === 'bars').length * 100) / 100 : 1;
    } else {
      weights[factor.id] = Math.round(fallback * 100) / 100;
    }
  }

  return {
    computed_at: new Date(now).toISOString(),
    horizon,
    windows: icRows.length,
    sample: icRows[0]?.__sample ?? 0,
    factors,
    weights,
  };
}
