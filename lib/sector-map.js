/**
 * 产业链映射：给个股找一个「对得上的外盘参照」，而不是拿五大指数均值代表所有票。
 *
 * 只在国内可访问的东财行情里挑标的（105.* 美股），映射不到就明确回落大盘均值，
 * 并在结果里标出来——不要让使用者以为这是产业链分。
 */

/** 行业 → 外盘对标。顺序即优先级。 */
export const SECTOR_PEERS = [
  {
    pattern: /半导体|芯片|集成电路|分立器件|光刻|存储|封测/,
    label: '半导体',
    peers: [
      { secid: '105.NVDA', name: '英伟达' },
      { secid: '105.AMD', name: '超威半导体' },
      { secid: '105.MU', name: '美光科技' },
      { secid: '105.ASML', name: '阿斯麦' },
      { secid: '105.TXN', name: '德州仪器' },
    ],
  },
  {
    pattern: /通信设备|光模块|光器件|光纤|通信服务/,
    label: '通信设备',
    peers: [
      { secid: '105.LITE', name: 'Lumentum' },
      { secid: '105.NVDA', name: '英伟达' },
    ],
  },
  {
    pattern: /元件|印制电路|PCB|覆铜板|被动元件/,
    label: '元件',
    peers: [
      { secid: '105.TXN', name: '德州仪器' },
      { secid: '105.LITE', name: 'Lumentum' },
    ],
  },
]

/** None when the industry has no sensible overseas twin. */
export function peersForIndustry(industry) {
  const text = typeof industry === 'string' ? industry : ''
  if (text.length === 0) return null
  return SECTOR_PEERS.find((entry) => entry.pattern.test(text)) ?? null
}

/**
 * 拉一次对标标的的涨跌幅。
 * @param {{peers: Array<{secid: string, name: string}>, fetchImpl?: typeof fetch, timeoutMs?: number}} input
 */
export async function fetchPeerMoves({ peers, fetchImpl = fetch, timeoutMs = 8000 }) {
  const list = Array.isArray(peers) ? peers : []
  if (list.length === 0) return []
  const url = `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&fields=f2,f3,f12,f14&secids=${list.map((peer) => peer.secid).join(',')}`
  const response = await fetchImpl(url, {
    headers: { 'user-agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  const body = await response.json()
  return (body?.data?.diff ?? [])
    .map((row) => ({
      code: String(row?.f12 ?? ''),
      name: String(row?.f14 ?? ''),
      price: Number(row?.f2),
      changePct: Number(row?.f3),
    }))
    .filter((row) => Number.isFinite(row.changePct))
}

/** 与 scoreGlobal 同一把尺子，只是换成产业链标的。 */
export function scorePeerMoves(moves = []) {
  const usable = (Array.isArray(moves) ? moves : []).filter((row) => Number.isFinite(row?.changePct))
  if (usable.length === 0) return null
  const average = usable.reduce((sum, row) => sum + row.changePct, 0) / usable.length
  const seen = usable.map((row) => `${row.name} ${row.changePct > 0 ? '+' : ''}${row.changePct.toFixed(2)}%`).join('、')
  const reason = `${seen}（对标均值 ${average > 0 ? '+' : ''}${average.toFixed(2)}%）`
  if (average >= 1) return { score: 2, reason: `${reason}（产业链偏强）` }
  if (average >= 0) return { score: 1, reason: `${reason}（产业链平稳）` }
  return { score: 0, reason: `${reason}（产业链偏弱）` }
}
