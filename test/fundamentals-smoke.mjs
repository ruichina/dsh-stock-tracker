import assert from 'node:assert/strict'
/**
 * 业绩三件套里新增的两件：扣非质量与估值分位。
 *
 * 这两块都只做纯计算，网络部分在 scan 里，所以这里用构造好的输入把边界钉死：
 * 缺数据不能编、亏损股不能算负扣非率、池子小于 3 只不给百分位。
 */
import { blendPerformance, deductAdjustment, deductRatio, valuationScore } from '../lib/fundamentals.js'

const results = []
const check = (name, fn) => {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error.message })
  }
}

check('金额口径优先：扣非净利润 / 归母净利润', () => {
  assert.equal(deductRatio({ netProfit: 1000, deductProfit: 950 }), 0.95)
})

check('金额缺失时退回每股口径', () => {
  assert.equal(deductRatio({ eps: 2, deductEps: 1.4 }), 0.7)
})

check('亏损或零利润不算扣非率', () => {
  assert.equal(deductRatio({ netProfit: -100, deductProfit: -120 }), null)
  assert.equal(deductRatio({ eps: -1, deductEps: -1.2 }), null)
  assert.equal(deductRatio(null), null)
  assert.equal(deductRatio({ netProfit: 100 }), null)
})

check('扣非率越高扣分越少', () => {
  assert.equal(deductAdjustment(0.99).delta, 0)
  assert.equal(deductAdjustment(0.85).delta, -0.2)
  assert.equal(deductAdjustment(0.65).delta, -0.5)
  assert.equal(deductAdjustment(0.3).delta, -0.8)
  assert.equal(deductAdjustment(null).delta, 0)
  assert.match(deductAdjustment(0.5).note, /含金量低/)
})

check('池内估值分位：越便宜分越高', () => {
  const pool = [{ pe: 10, pb: 1 }, { pe: 20, pb: 2 }, { pe: 40, pb: 4 }, { pe: 15, pb: 1.5 }]
  assert.equal(valuationScore({ pe: 10, pb: 1 }, pool), 2)
  assert.equal(valuationScore({ pe: 40, pb: 4 }, pool), 0)
  assert.equal(valuationScore({ pe: 15, pb: 1.5 }, pool), 1.3)
})

check('池子太小或数值缺失时不编估值分', () => {
  assert.equal(valuationScore({ pe: 10, pb: 1 }, [{ pe: 10, pb: 1 }]), null)
  assert.equal(valuationScore({ pe: null, pb: null }, [{ pe: 1, pb: 1 }, { pe: 2, pb: 2 }, { pe: 3, pb: 3 }]), null)
  assert.equal(valuationScore(null, []), null)
})

check('亏损股的负 PE 被忽略，只用 PB 打分', () => {
  const pool = [{ pe: 10, pb: 1 }, { pe: 20, pb: 2 }, { pe: 30, pb: 3 }, { pe: -5, pb: 4 }]
  const score = valuationScore({ pe: -3, pb: 1 }, pool)
  assert.equal(score, 2)
})

check('估值与扣非一起合进业绩分，且不出 0–2', () => {
  assert.deepEqual(blendPerformance({ base: 2, valuation: null, ratio: 0.99 }), { score: 2, note: '扣非率 99%，利润几乎全来自主营' })
  assert.equal(blendPerformance({ base: 2, valuation: 0, ratio: 1 }).score, 1.4)
  assert.equal(blendPerformance({ base: 0, valuation: null, ratio: 0.3 }).score, 0)
  assert.equal(blendPerformance({ base: 0.2, valuation: null, ratio: null }).note, null)
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(`${item.ok ? '✓' : '✗'} ${item.name}${item.ok ? '' : ` — ${item.message}`}`)
}
console.log(`\n${results.length - failed.length}/${results.length} 项通过`)
if (failed.length > 0) process.exitCode = 1
