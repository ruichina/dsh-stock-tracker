process.env.DSH_STOCK_TRACKER_CACHE_TTL = '0'
import assert from 'node:assert/strict';
import { assessT, decideAction, analyzeStock, buildTPlan, ACTIONS } from '../lib/analyze.js';
import { stopPrice } from '../lib/ledger.js';

const quiet = () => {};

function scoresOf(overrides = {}) {
  return { capital: 1, trend: 1, catalyst: 1, performance: 1, global: 1, ...overrides };
}

function reasonsOf(scores) {
  const out = {};
  for (const [key, value] of Object.entries(scores)) out[key] = `${key} 理由 ${value}`;
  return out;
}

function decide(overrides = {}) {
  const scores = scoresOf(overrides.scores);
  const total = Object.values(scores).reduce((sum, value) => sum + value, 0);
  return decideAction({
    scores,
    reasons: reasonsOf(scores),
    total,
    price: overrides.price ?? 100,
    changePct: 1,
    levels: { trial: 98, add1: 96, add2: 93, reduce: 110, stop: 94 },
    position: overrides.position ?? null,
  });
}

const cases = [];
function check(name, fn) {
  cases.push({ name, fn });
}

check('breaks below the stop and exits first', () => {
  const verdict = decide({
    scores: { capital: 2, trend: 2, catalyst: 2, performance: 2, global: 2 },
    price: 90,
    position: { price: 100, quantity: 100, last_price: 90, pnl_pct: -10 },
  });
  assert.equal(verdict.action, 'close');
  assert.ok(verdict.confidence >= 0.9);
  assert.ok(verdict.reasons.length > 0);
  assert.ok(verdict.risks.length > 0);
});

check('cuts a losing position when trend and capital both fail', () => {
  const verdict = decide({
    scores: { trend: 0, capital: 0 },
    price: 94,
    position: { price: 100, quantity: 100, last_price: 94, pnl_pct: -6 },
  });
  assert.equal(verdict.action, 'close');
});

check('cuts a position that scores three or less', () => {
  const verdict = decide({
    scores: { capital: 1, trend: 0, catalyst: 1, performance: 0, global: 1 },
    position: { price: 100, quantity: 100, last_price: 100, pnl_pct: 0 },
  });
  assert.equal(verdict.action, 'close');
});

check('trims when trend and capital are both absent but the total is not fatal', () => {
  const verdict = decide({
    scores: { trend: 0, capital: 0, catalyst: 2, performance: 2, global: 1 },
    position: { price: 100, quantity: 100, last_price: 101, pnl_pct: 1 },
  });
  assert.equal(verdict.action, 'reduce');
});

check('opens a new position on a strong trend with money behind it', () => {
  const verdict = decide({ scores: { trend: 2, capital: 2 } });
  assert.equal(verdict.action, 'open');
  assert.equal(ACTIONS.open.label, '建仓');
});

check('adds to an existing position instead of opening a new one', () => {
  const verdict = decide({
    scores: { trend: 2, capital: 2 },
    position: { price: 95, quantity: 100, last_price: 100, pnl_pct: 5 },
  });
  assert.equal(verdict.action, 'add');
  assert.ok(verdict.reasons.some((line) => line.includes('加仓') && line.includes('浮盈 5.00%')), verdict.reasons.join(' | '));
});

check('trims a big winner that has gone quiet', () => {
  const verdict = decide({
    scores: { trend: 1, capital: 1 },
    price: 120,
    position: { price: 100, quantity: 100, last_price: 120, pnl_pct: 20 },
  });
  assert.equal(verdict.action, 'reduce');
});

check('holds a position that still scores well', () => {
  const verdict = decide({
    scores: { capital: 1, trend: 2, catalyst: 1, performance: 1, global: 1 },
    position: { price: 100, quantity: 100, last_price: 104, pnl_pct: 4 },
  });
  assert.equal(verdict.action, 'hold');
});

check('whispers a watch on an unremarkable candidate', () => {
  const verdict = decide({ scores: { capital: 1, trend: 1, catalyst: 1, performance: 1, global: 1 } });
  assert.equal(verdict.action, 'watch');
});

check('every verdict renders a one-liner and both evidence lists', () => {
  for (const scores of [
    { trend: 2, capital: 2 },
    { trend: 0, capital: 0, catalyst: 1 },
    { trend: 1, capital: 1, catalyst: 1, performance: 1, global: 1 },
  ]) {
    const verdict = decide({ scores });
    assert.equal(typeof verdict.oneLiner, 'string');
    assert.ok(verdict.oneLiner.length > 8);
    assert.ok(verdict.reasons.length >= 2, verdict.reasons.join(' | '));
    assert.ok(verdict.risks.length > 0);
  }
});

/** Fake east-money responses, enough for every dimension to score. */
function fakeFetch(url) {
  const text = String(url);
  if (text.includes('ulist.np')) {
    // The snapshot leg asks for one stock secid; the index leg asks for 100.* codes.
    if (/secids=[01]\.600519/.test(text)) {
      return Promise.resolve(json({
        data: {
          diff: [{ f2: 100, f3: 1.2, f8: 0.35, f9: 21, f12: '600519', f14: '贵州茅台', f20: 1.9e12, f23: 7.8, f100: '白酒Ⅱ' }],
        },
      }));
    }
    return Promise.resolve(json({
      data: { diff: [{ f2: 2.1, f3: 0.44, f12: 'DJIA', f14: '道琼斯' }] },
    }));
  }
  if (text.includes('fflow')) {
    return Promise.resolve(json({
      data: {
        klines: [1, 2, 3, 4, 5, 6].map((day) => (
          `2026-12-0${day},12000000,0,0,0,0`
        )),
      },
    }));
  }
  if (text.includes('fqkline/get')) {
    // Tencent is the primary daily-kline source, so the stub has to answer it;
    // otherwise every verdict would be produced from a fallback plus a warning.
    const rows = [];
    for (let index = 0; index < 40; index += 1) {
      const close = (90 + index * 0.5).toFixed(2);
      rows.push([`2026-10-${String((index % 28) + 1).padStart(2, '0')}`, close, close, close, close, '1000']);
    }
    return Promise.resolve(json({ data: { sh600519: { qfqday: rows } } }));
  }
  if (text.includes('kline/get')) {
    const klines = [];
    for (let index = 0; index < 40; index += 1) {
      const close = 90 + index * 0.5;
      klines.push(`2026-10-${String((index % 28) + 1).padStart(2, '0')},${close},${close},${close},${close},1000,${20000000}`);
    }
    return Promise.resolve(json({ data: { klines } }));
  }
  if (text.includes('push2.eastmoney.com/api/qt/stock/get')) {
    // Industry/market-cap snapshot feeds the cross-sectional neutralisation.
    return Promise.resolve(json({
      data: { f43: 9000, f57: '600519', f58: '贵州茅台', f59: 2, f116: 1.9e12, f127: '白酒Ⅱ', f162: 2100, f167: 780, f168: 35 },
    }));
  }
  if (text.includes('np-anotice')) {
    return Promise.resolve(json({ data: { list: [{ title: '公司发布业绩预告', notice_date: new Date().toISOString().slice(0, 10) + ' 00:00:00', columns: [] }] } }));
  }
  if (text.includes('datacenter')) {
    return Promise.resolve(json({
      result: { data: [{ TOTALOPERATEREVETZ: 21.5, PARENTNETPROFITTZ: 33.2, ROEJQ: 19.4, REPORT_DATE_NAME: '2026三季报' }] },
    }));
  }
  return Promise.resolve(json({}));
}

function json(body) {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

check('analyzeStock fuses quote, enrichment and rules into one verdict', async () => {
  const position = { code: '600519', name: '贵州茅台', price: 90, quantity: 100, last_price: 90 };
  const analysis = await analyzeStock({
    code: '600519',
    position,
    settings: { provider: 'eastmoney', timeoutMs: 5000 },
    now: Date.parse('2026-12-04T13:00:00Z'),
    fetchImpl: fakeFetch,
    quoteFetcher: async () => ({ code: '600519', name: '贵州茅台', price: 100, change_pct: 1.2, source: 'eastmoney' }),
  });
  assert.equal(analysis.code, '600519');
  assert.equal(analysis.price, 100);
  assert.ok(Object.keys(ACTIONS).includes(analysis.verdict.action));
  assert.equal(analysis.verdict.action_label, ACTIONS[analysis.verdict.action].label);
  assert.ok(analysis.verdict.reasons.length > 0);
  assert.ok(analysis.verdict.risks.length > 0);
  assert.ok(analysis.reasons.trend.length > 0);
  // A position up 11% must be on the trailing rule, not the raw hard stop.
  assert.equal(analysis.stop_plan.hard, stopPrice({ price: 90 }));
  assert.ok(analysis.position.stop >= analysis.stop_plan.hard);
  assert.equal(analysis.position.stop, analysis.stop_plan.effective);
  assert.match(analysis.stop_plan.rule, /止损上移/);
  assert.ok(analysis.levels.add1 < analysis.price);
  assert.ok(analysis.levels.reduce > analysis.price);
  assert.deepEqual(analysis.warnings, []);
  assert.ok(analysis.tPlan, 'a held position gets a T plan');
  assert.ok(analysis.tPlan.buy_price < analysis.price);
  assert.ok(analysis.tPlan.sell_price > analysis.price);
  assert.ok(analysis.tPlan.basis.some((line) => line.includes('成本 90.00')));
});

check('buildTPlan brackets the live price with the recent daily range', () => {
  const klines = [0, 1, 2, 3, 4].map(() => ({ close: 100, high: 103, low: 97 }));
  const plan = buildTPlan({ price: 100, klines, position: { price: 95, stop: 88.35 } });
  assert.ok(plan.buy_price < 100 && plan.sell_price > 100);
  assert.equal(plan.swing_pct, 6);
  assert.ok(plan.basis.length >= 2);
  assert.ok(plan.size_hint.includes('1/3'));
  assert.match(plan.warning, /接不回/);
});

check('buildTPlan clamps a wild range and always beats a stop', () => {
  const wild = buildTPlan({ price: 10, klines: [{ close: 10, high: 15, low: 5 }], position: null });
  assert.equal(wild.swing_pct, 6);
  assert.ok(wild.sell_price > wild.buy_price);
  assert.match(wild.basis.join(' '), /跌破 9\.30/);
});

check('analyzeStock keeps working when the quote source is unreachable', async () => {
  const position = { code: '000001', name: '平安银行', price: 10, quantity: 1000, last_price: 10 };
  const analysis = await analyzeStock({
    code: '000001',
    position,
    settings: { provider: 'eastmoney', timeoutMs: 5000 },
    fetchImpl: fakeFetch,
    quoteFetcher: async () => { throw new Error('boom'); },
  });
  assert.equal(analysis.price, 10);
  assert.ok(analysis.warnings.some((line) => line.includes('实时行情获取失败')));
  assert.ok(Object.keys(ACTIONS).includes(analysis.verdict.action));
});

// 做 T 的可行性是纯规则，单独测三种边界：够振幅、振幅不够、已在清仓区。
cases.push({
  name: 'assessT: 振幅够且在清仓区上方才适合做 T',
  fn: () => {
    const ok = assessT({ price: 100, swingPct: 3, clearPrice: 90 });
    assert.equal(ok.suitable, true);
    assert.equal(ok.swing_pct, 3);
    assert.match(ok.reason, /高抛参考 101\.5/);
    assert.match(ok.reason, /回补参考 98\.5/);

    const thin = assessT({ price: 100, swingPct: 1.5, clearPrice: 90 });
    assert.equal(thin.suitable, false);
    assert.match(thin.reason, /振幅只有 1\.5%/);

    const inExit = assessT({ price: 88, swingPct: 3, clearPrice: 90 });
    assert.equal(inExit.suitable, false);
    assert.match(inExit.reason, /清仓区/);

    const noPrice = assessT({ price: 0, swingPct: 3, clearPrice: 90 });
    assert.equal(noPrice.suitable, false);
    assert.match(noPrice.reason, /没有可用现价/);
  },
});

let passed = 0;
const failures = [];
for (const item of cases) {
  try {
    await item.fn();
    passed += 1;
  } catch (error) {
    failures.push(`${item.name}: ${error.message}`);
  }
}
if (failures.length > 0) {
  console.error(`analyze smoke: ${passed} checks failed ${failures.length}`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(`analyze smoke: ${passed} checks failed 0 — ok`);
