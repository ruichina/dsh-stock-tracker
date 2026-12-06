import { marketSnapshot } from '../lib/market.js'

const snap = await marketSnapshot({ timeoutMs: 12000 })
console.log(JSON.stringify({
  headline: snap.headline,
  regime: snap.regime,
  turnover: snap.turnover,
  breadth: snap.breadth,
  global: snap.global,
  northbound: snap.northbound,
  news: snap.news,
  dimensions: snap.dimensions.map((d) => ({ id: d.id, title: d.title, label: d.label, quality: d.quality, evidence: d.evidence })),
  position: snap.position,
  data_quality: snap.data_quality,
  warnings: snap.warnings,
  indices: {
    core: snap.indices.core.map((r) => ({ name: r.name, price: r.price, chg: r.change_pct, ma20: r.ma20, ma60: r.ma60, above: r.above, align: r.alignment, stage: r.stage, done: r.done })),
    reference: snap.indices.reference.map((r) => r.name),
    sentiment: snap.indices.sentiment.map((r) => ({ name: r.name, chg: r.change_pct, done: r.done })),
  },
}, null, 2))
