# dsh-stock-tracker

DeepSeek Harness 插件：把 A 股持仓记到本地台账，用五个 tool 读写、扫描候选、清仓，并在左侧面板列里
提供一个「股票台账」页面（推荐 / 我的持仓 / 历史 三个 tab）。

台账固定存放在 `~/.dsh/stock-tracker/ledger.json`（`DSH_STOCK_TRACKER_LEDGER` 可覆盖，
只给测试用）。

## 界面

点左侧面板列的「股票台账」图标（`sidebar.panellist`，order 5）。入口只注册一次，页面里的三个
tab 是**同一页面内的状态切换**，没有额外 slot。窗口多宽表格就多宽，不做居中留白。

- **推荐**（默认）：拉 `POST /api/dsh-stock-tracker/scan`，列出代码 / 名称 / 评分 / 现价 / 试仓 / 加仓 / 减仓 / 止损 / 状态；点任意一行，同样会拉 `POST /api/dsh-stock-tracker/analyze` 做一次实时分析（结论、依据、机会、风险、做 T 方案），和「我的持仓」点开看到的是同一套规则。
  试仓 / 加仓 / 减仓 / 止损 / 状态。命中已有持仓的候选整行高亮（品牌色 8% 底色 + 左侧 3px
  竖条），状态列写「持仓中 · 成本 X · 浮盈/浮亏 Y%」。表格下方灰字给出
  「已过滤创业板 N 只、科创板 M 只，扫描时间」。行情源未配置时价格与价位列一律显示
  「未配置行情源」，不填假数字。
  点选任意一行，表格下方展开该股的「为什么推荐它」：五维得分与每维理由、机会清单、
  风险清单（都由 Host 在 `describeCandidate()` 里算好并随 `/scan` 返回），以及五档价位。
  再点同一行收起。选中行底色加深到品牌色 14%，持仓行左侧的 3px 竖条始终保留。
  表底右侧有「只看未持仓」勾选框：勾上会带着 `exclude_held: true` 重新调 `/scan`，
  持仓的候选在服务端就被剔掉（计数写在 `counts.held_hidden`），页面不会自己过滤。
  每行末尾还有一个「+」按钮：弹窗里手动填买入价与股数（价格默认取现价），确认后调
  `POST /api/dsh-stock-tracker/open`，与 `stock_open` 落到**同一个** `StockLedger.open()`，
  六位代码、价格、股数的校验都在这一个方法里，工具和页面不会各算各的。
- **我的持仓**：拉 `POST /api/dsh-stock-tracker/ledger`，多出止损价（成本 × 0.93）与
  距止损百分比两列；表底汇总总市值 / 总成本 / 总浮盈 / 总浮盈率 / 最大单一持仓占比；
  每行四个按钮，弹窗里的校验失败（价格为空、股数不是正整数、减仓超过持有）会直接把错误
  写在弹窗里，不会静默失败：
  - **加仓**：填成交价与股数 → `POST /api/dsh-stock-tracker/open`（与 `stock_open` 同一个方法，成本按加权平均重算）；
  - **减仓**：卖出部分股份 → `POST /api/dsh-stock-tracker/reduce`（与 `stock_reduce` 同一方法）。成本均价不动，
    这一笔的已实现盈亏累加到持仓上，表格里多一列「已做T盈亏」，表底汇总也有「已做T盈亏」合计；
  - **编辑**：修正成本价与股数 → `POST /api/dsh-stock-tracker/edit`（与 `stock_edit` 同一方法），
    只改这两个字段，已实现盈亏不动，止损价跟着新成本重算；
  - **清仓**：弹窗输入清仓价 → `POST /api/dsh-stock-tracker/close`。
  进入这个 tab 时会自动调一次 `POST /api/dsh-stock-tracker/refresh`（与 `stock_refresh` 共用 `refreshPositions()`），
  所以现价与浮盈是当天的，而不是上次 `stock_refresh` 留下的旧值。
  点任意一行，下方会拉 `POST /api/dsh-stock-tracker/analyze` 给出实时结论（建仓 / 加仓 /
  持有观察 / 观察 / 减仓 / 清仓）、依据、风险、价位与**做T方案**（回补价 / 减仓价 / 用多少仓位），
  规则见文末「实时分析规则」。
- **历史**：拉 `POST /api/dsh-stock-tracker/history`，顶部四张卡（累计已实现盈亏、胜率、
  平均持有天数、清仓笔数），下面是代码 / 名称 / 成本 / 清仓价 / 数量 / 已实现盈亏 / 盈亏率 /
  持有天数 / 清仓日期。表顶有月份下拉：选中某个月会把 `{ month: "YYYY-MM" }` 发给 Host，
  返回的行与四张卡都只统计这一个月（胜率等汇总仍由 Host 算，页面不重复实现）。

数字口径：**红涨绿跌**（A 股习惯），金额千分位两位小数，涨跌幅带正负号。页面只负责格式化，
盈亏、止损、清仓成本全部由 Host 计算（`/close` 与 `stock_close` 复用同一个
`StockLedger.close()`，没有第二套算法）。

## Tools

| Tool | 入参 | 作用 |
| --- | --- | --- |
| `stock_open` | `code`、`price`、`quantity`，可选 `name` | 校验 6 位代码后记录一笔买入；同一代码按成交量加权平均成本合并。返回算好的 `pnl` / `pnl_pct`。 |
| `stock_refresh` | 可选 `code`、`price` | 刷新现价并重算 `pnl` / `pnl_pct`。传 `price` 时离线更新；不传则联网抓行情（腾讯，失败回退新浪、再回退东方财富）。省略 `code` 刷新全部持仓。 |
| `ledger_view` | 可选 `code` | 查看持仓与组合合计：`cost`、`market_value`、`pnl`、`pnl_pct`。 |
| `stock_scan` | `market`（只接受 `main_board`），可选 `limit` | 扫描主板候选并在服务端打 0–2 分；每条带 `scores` / `reasons` / `levels` / `detail.opportunity` / `detail.risk`，返回按总分排序的列表。 |
| `stock_close` | `code`、`close_price` | 清仓：从持仓移除、写入 `closed`，返回 `realized_pnl` / `realized_pct` / `hold_days`；和页面清仓按钮走同一个方法。 |
| `stock_reduce` | `code`、`price`、`quantity` | 减仓（做T的高抛）：成本均价不变，这一笔的已实现盈亏累加到持仓的 `realized_pnl`；卖光时自动写入一条 `closed`（含累计已实现盈亏）。和页面「减仓」同一方法。 |
| `stock_edit` | `code`、`price`、`quantity` | 修正成本价与股数（修错用），不动现金也不影响已实现盈亏；和页面「编辑」同一方法。 |
| `stock_review` | 可选 `horizon`（3–20，默认 5） | 复盘：把历史上「建仓档」的推荐按前向收益统计，给出每条 `forward_pct` 与整体命中率、平均收益、盈亏比。只统计建仓档——弱观察档写着「不挂买单」，不该算进胜率。 |
| `stock_review` | 可选 `horizon`（3–20，默认 5） | 复盘：把历史上「建仓档」的推荐按前向收益统计，给出每条 `forward_pct` 与整体命中率、平均收益、盈亏比。只统计建仓档——弱观察档写着「不挂买单」，不该算进胜率。 |

约定：

- `code` 是 6 位数字**字符串**，必须带前导零（`000001`，不是 `1`）。
- `price` 是每股价格，`quantity` 是正整数股数。
- `pnl = (last_price - price) * quantity`，`pnl_pct = (last_price - price) / price * 100`。
- `pnl_pct` 是百分比数值：`1.23` 表示 +1.23%。
- 所有 `pnl` / `pnl_pct` 都由服务端现算，调用方不需要自己算，也不会读到和价格字段不一致的旧值。
- 新仓位 `last_price = price`（浮盈为 0）；重复建仓保留已有 `last_price`。
- 只更新已存在的持仓；`stock_refresh` 不会凭空建仓。
- 并发调用通过进程内队列串行化，落盘用「临时文件 + rename」，不会写坏文件。
- 台账不是合法 JSON 时直接报错，不会被静默覆盖。
- 做T的账：`stock_reduce` 只把「卖出的那些股」的盈亏记到持仓的 `realized_pnl`（同时累加
  `sold_quantity`），成本均价不变；之后再 `stock_open` 低价买回，就能看到这轮 T 到底赚没赚。
  卖光时写入的 `closed` 记录里 `quantity` 是这一轮累计卖出的股数，`realized_pnl` 是各腿之和。
- 清仓收益 `realized_pnl = (close_price - cost) * quantity`，`realized_pct` 以成本为基数，
  `hold_days` 至少为 1；没有该代码持仓时 `stock_close` 与 `/close` 都返回明确错误。

## 台账格式

```json
{
  "version": 1,
  "updated_at": "2026-12-04T12:30:00.000Z",
  "positions": [
    {
      "code": "600519",
      "name": "贵州茅台",
      "price": 1550,
      "quantity": 200,
      "last_price": 1613,
      "pnl": 12600,
      "pnl_pct": 4.06,
      "opened_at": "2026-12-04T12:00:00.000Z",
      "updated_at": "2026-12-04T12:30:00.000Z"
    }
  ],
  "closed": [
      {
        "code": "000001",
        "name": "平安银行",
        "cost": 11.5,
        "quantity": 1000,
        "close_price": 12.19,
        "realized_pnl": 690,
        "realized_pct": 6,
        "opened_at": "2026-12-04T12:00:00.000Z",
        "closed_at": "2026-12-05T02:00:00.000Z",
        "hold_days": 1
      },
  ]
}

旧文件没有 `closed` 字段也能读（当作空数组），下次写入时补齐。
```

## 扫描（stock_scan）

只出主板，是三件事一起做出来的：

1. **板块过滤在代码里，不在提示词里**。`lib/scan.js` 的 `isMainBoard()` 是唯一闸门：
   只放过 `600/601/603/605` 与 `000/001/002/003` 开头的六位代码，`300xxx / 301xxx`（创业板）
   与 `688xxx / 689xxx`（科创板）在合并候选池时就被丢掉，最终候选列表前还会再过滤一次。
   `market` 的取值域只有 `["main_board"]`，没有"创业板"这个选项可以传。
2. **打分在服务端**，五个维度各 0–2 分，合计 0–10：

   | 维度 | 依据 | 2 分 | 1 分 | 0 分 |
   | --- | --- | --- | --- | --- |
   | 资金 | 近 5 日主力净流入 / 近 5 日成交额 | ≥ 8% | ≥ 2% | 其余或缺数据 |
   | 趋势 | 收盘价与 MA5/MA20、20 日涨幅 | 收在 MA20 上方且 MA5 > MA20 且 20 日涨 | 仅站上 MA20 | 跌破 MA20 |
   | 催化 | 近 14 天公告 | 命中预增/中标/回购/增持/分红/重组/涨价等关键词 | 有公告但无强催化 | 近 14 天无公告 |
   | 业绩 | 最新报告期营收同比、净利同比、ROE | 净利 > 15% 且营收正增长且 ROE > 10% | 净利 > 0 或 ROE > 8% | 其余或缺数据 |
   | 外盘 | 美股三大均值与恒生当日涨跌 | 两边都涨 | 一边涨 | 都跌或缺数据 |

   每个候选都带 `scores`（五项分值）、`reasons`（五项理由）和 `score_total`，
   调用方不需要再做任何加总或排序。
3. **行情凭证只在 Host 设置里**。见下一节。

返回里还有 `counts`（含 `excluded_boards: { growth, star }`，用来核对过滤确实发生）、
`global`（外盘快照）、`warnings`、`scoring`（评分口径）与 `disclaimer`。

### 选股模型：横截面因子（0.15.0 起）

一档的「五维主观打分」已经换成可检验的多因子流程，权重不再拍脑袋：

1. **因子库**（16 个，全部在 `lib/factors.js`）
   - 趋势：20/60 日涨幅、均线多头排列、距 52 周高点
   - 估值：PE 倒数、PB 倒数
   - 质量：ROE、毛利率、每股经营现金流/每股收益
   - 成长：营收同比、净利同比
   - 资金：5 日主力净流入占成交额、换手率、20 日成交额（对数）
   - 波动：ATR(14)、5 日平均振幅（越低越好）
2. **处理链**：MAD 去极值（median ± 3×1.4826×MAD）→ **行业中性 + 市值中性**（先按行业去均值，再对 log 市值回归取残差）→ Z-score → 方向统一 → 加权合成 → 百分位
3. **评分**：`score_total` 仍是 0–10，但含义变成「因子复合分的横截面百分位 × 10」，其中 80% 来自因子、10% 来自事件、10% 来自外盘；候选还带 `composite_z`、`evidence`（每个维度的原始因子值与文字）、`events`（近 14 天公告的正/负面事件）
4. **权重校准**：`stock_calibrate`（或页面同一个方法）抽样 20–80 只主板股票拉日线，按前向 5 日收益逐窗口算每个因子的 Rank IC，按 ICIR 归一化成权重，写到台账同目录的 `factors.json`。只有日线类因子可校准，基本面因子取价格类权重的平均值。**超过 30 天自动回落等权**，报告里 `factor_weights.source` 会写 `calibrated`、`equal` 或 `stale`。
5. **事件驱动**：公告关键词扩到预增/业绩预告/中标/订单/回购/增持/股权激励/调研/扩产/涨价，负面词（减持/解禁/立案/处罚/预亏…）会压低催化分并进 `detail.risk`。

不做的事：不碰机器学习（样本量与标签噪声决定个人做必输），暂不做分层回测页；这两条写在 README 里，避免以后误以为「没做就是漏了」。

### 评分与权重

| 维度 | 权重 | 说明 |
| --- | --- | --- |
| 趋势 | 0.30 | 20/60 日涨幅、均线排列、距 52 周高点 |
| 资金 | 0.25 | 5 日主力净流入占成交额、换手率、成交额 |
| 业绩 | 0.20 | 营收/净利同比、ROE、毛利率、现金流含量 |
| 催化 | 0.15 | 近 14 天公告，回购/业绩预告满分 |
| 外盘 | 0.10 | 美股三大指数 + 恒生隔夜表现 |

各维度按 0–2 打分，加权后 ×5 折算到 0–10。扣分与否决：

- 外盘弱势（外盘 0 分）扣 1 分；
- 近 14 天有**减持 / 问询 / 解禁**公告，评分封顶 5 分；
- 催化分级：回购、业绩预告（预增/预盈/扭亏/业绩快报）记满分；普通公告、互动易回复最多 1 分。

分档（表格里的「建议」列）：

| 分数 | 档位 | 动作 |
| --- | --- | --- |
| ≥8，且资金 ≥1、外盘不为 0 | 建仓 | 给试仓价与止损价 |
| 6.5–7.9 | 观察待回踩 | 必须给出试仓价的触发条件，不到价不动手 |
| 5–6.4 | 弱观察 | 不挂买单 |
| <5 | 剔除 | 不进入列表 |

**业绩维度（0.23.0 起）**：在增速与 ROE 之外再叠两件事——①**池内估值分位**：把本轮候选的 PE、PB 排个名，越便宜分越高（亏损股 PE 为负，只用 PB）；②**扣非率**：扣非净利润 ÷ 归母净利润，低于 0.95 起逐级打折，低于 0.6 直接 −0.8，避免「卖资产赚的钱」把业绩分撑起来。两项都缺数据时保持原口径，不猜。

### 候选池卫生（0.21.1）

打分前先过五道闸门：ST／退市风险、上市不足 60 日（日线少于 60 根）、一字板、近 20 日涨幅超过 60%、成交额不足 2 亿。被剔除的数量与原因进 `counts.rejected_universe` / `counts.rejected_reasons`。

缺日线（不足 21 根）的票标 `data_quality: "存疑"`，即使够 8 分也不进建仓档，`trigger` 里写明降级原因；走备源（腾讯→新浪→东财）只记 warning，不算存疑。

每行另有 `status`：空仓为 待触发 / 已回踩 / 已突破；持仓为 持仓中 / 已止盈 / 已止损。

### 资金与量能信号

- 资金多日趋势：近 3 日 / 5 日主力净额、连续流入天数、大单+超大单占比（取 `fflow` 的 大单/超大单 字段）。
- 量能结构：近 10 日上涨日均量 vs 下跌日均量（比值 <1 且当日回调 → 「回调放量：抛压偏重」）。
- 背离预警：RSI(6) 顶背离（价新高、RSI 新低）与「价涨钱走」（近 5 日涨 >2% 但资金净流出）。
- 以上任一命中都会进 `signals` 并 **−0.4 分**（最多两条），同时写进 `reasons.capital` 与 `detail.risk`。

### 价位与仓位

四档价位不再按固定百分比反推，而是锚在日线上，每个价位都带 `anchor` 说明：

| 档位 | 锚定方式 | 兜底 |
| --- | --- | --- |
| 试仓 | 现价下方最近的 MA5 / MA10 / MA20 / 平台下沿 | 缺少均线时按 −2% |
| 加仓 | 试仓价再下方的支撑（MA10 / 平台下沿） | 试仓价 −3% |
| 减仓 | 20 日平台高点 | 没有前高时按 +10% |
| 止损 | min(平台下沿 ×0.99, 现价 − 2×ATR)，限制在 −4% ~ −14% | — |

现价与试仓价的距离会做合理性提示：<1.5% 记「位置偏高，不追」，>8% 记「明显走弱，需要重新评估」。

仓位建议随档位给出：建仓档 10–20% 试仓、加仓后合计不超过 30%、单票封顶 30%；观察待回踩档不挂买单；弱观察档 0。

止损有两套口径：**建仓止损**用上面的 ATR/平台锚定；**持仓止损**用 `stop_plan`——硬止损仍是成本 ×0.93，浮盈 5% 后上移到成本线，浮盈 10% 后跟 MA10 与成本线孰高；ATR 只决定新仓的止损，不会松掉已开仓的止损。
## 数据源与容错

行情分散在三个免费公开渠道上：**腾讯 `qt.gtimg.cn` / `web.ifzq.gtimg.cn` 首选，新浪 `hq.sinajs.cn` / `money.finance.sina.com.cn` 备选，东方财富做兜底**。每条腿都有备源，备源生效时会往 `warnings` 写一条「改用 XX 数据源」，不会假装数据是首选给的。

| 数据 | 首选 | 备源 | 兜底 |
| --- | --- | --- | --- |
| 实时价 | 腾讯 `qt.gtimg.cn/q=` | 新浪 `hq.sinajs.cn/list=`（必须带 Referer，否则回 `Kinsoku jikou desu!`） | 东方财富 `stock/get` |
| 日线（趋势、振幅） | 腾讯 `fqkline/get`（前复权，成交额按 收盘价 × 手数 × 100 折算） | 新浪 `CN_MarketData.getKLineData` | 东方财富 `push2his` 日 K |
| 候选池 | 新浪涨幅榜 + 成交额榜（各 80 只） | — | — |
| 主力资金 | 东方财富 `fflow/daykline`（腾讯 `ff_` 返回 `pv_none_match`，没有可用公开接口） | 东方财富 `fflow/kline` | — |
| 公告 | 东方财富公告接口 | — | — |
| 财务 | 东方财富 F10 主要指标 | — | — |
| 外盘 | 东方财富 `ulist` 快照（道指/纳指/标普/恒指/日经） | — | — |

缺哪条腿，对应维度就记 0 分并在 `reasons` 里说明（例如「日线不足 21 根，趋势无法判定」），
不会用假数字凑分；`warnings` 会指明是哪个接口不可用、最终用了谁。

## 行情源设置（凭据不进模型上下文）

设置走宿主 settings schema（`export const Config`，schemastery 定义，字段带默认值与说明）：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `provider` | `eastmoney` | `eastmoney` 免费无凭据；`tushare` 需要 token。 |
| `tushareToken` | 空 | 声明为 `role: 'secret'`；只在磁盘文件或环境变量里，不出现在任何 tool 返回值中。 |
| `tushareTokenEnv` | `TUSHARE_TOKEN` | 从这个环境变量读 token。 |
| `maxCandidates` | 20 | 进入打分的候选数（4–60）。 |
| `limit` | 10 | 默认返回条数（1–30）。 |
| `timeoutMs` | 9000 | 单个上游请求超时（2000–30000）。 |

优先级：环境变量 > `~/.dsh/stock-tracker/settings.json` > 插件条目配置 > 默认值。
token 在内存里是**不可枚举**属性，`JSON.stringify` 带不出去；对外只暴露
`tokenConfigured` 与 `tokenSource`（`env:NAME` / `file` / `none`）。
面板和 tool 都不会把 token 原样打出来，上游报错也会先做 `redact()` 再抛出。

`stock_scan` 只接受 `market`（枚举）和 `limit` 两个参数，没有任何"传 key"的口子。

宿主侧已经能读到这份 schema（`cordis_inspect_query` 的 Config 提供者把条目状态报成
`schema`，`tushareToken` 带 `x-cordis.role: "secret"`）。另外还有一个只读的
`/api/dsh-stock-tracker/settings`（GET 返回脱敏后的生效配置；POST 仅接受同源写入并
落盘到 `settings.json`）。

## 安装 / 更新

包本身是标准的 DSH bundle：`dsh.bundle.patch` 指向 `cordis.patch.yml`，其中插入一行
`stock-tracker`。

一律用 plugin manager 安装，不要绕过它直接改 profile 的 `package.json` 或跑 `pnpm add`
（profile 有 lockfile 供应链校验，手改容易被拦）。

**正式安装：装成 profile 里的独立副本**（不依赖本工作区，工作区删了也照跑）。
包已经发布到 npm，直接按版本装：

```
plugin_manager install_bundle registry="https://registry.npmjs.org" target="dsh-stock-tracker@0.24.0"
```

装好后 profile 的依赖是 `dsh-stock-tracker@0.24.0`，`node_modules/dsh-stock-tracker`
是真实目录（不是软链）。不带版本装的就是 `latest`。

改本地代码、还没发布时，也可以先打包再用 tarball 装：

```bash
npm pack --pack-destination "C:/Users/wangzr/.dsh/local-bundles"
```

```
plugin_manager install_bundle registry="https://registry.npmjs.org" \
  target="C:/Users/wangzr/.dsh/local-bundles/dsh-stock-tracker-0.24.0.tgz"
```

## 发布（维护者）

```bash
npm test --silent
npm publish --ignore-scripts --registry=https://registry.npmjs.org --access public
git tag -a v0.24.0 -m "dsh-stock-tracker 0.24.0" && git push origin v0.24.0
```

两个坑记一下：

- 仓库里的 `.github/workflows/publish.yml` 走 **trusted publishing**（OIDC）。要让 tag 推送自动
  发版，得先在 npm 包设置里登记 Trusted Publisher（GitHub Actions → `ruichina` /
  `dsh-stock-tracker` / `publish.yml`）；没登记时它会在 Publish 步骤失败，不影响本地 `npm publish`。
- 账号只开了安全密钥、没有 TOTP 时，CLI 发布会要求一次性密码。用一个勾了「Bypass two-factor
  authentication」的 Granular Access Token（限定本包）写进 `~/.npmrc` 就能免 OTP。

**改了代码怎么更新**：先抬 `package.json` 的 `version`（同版本会 `already-installed`），重新
`npm pack`，必要时 `plugin_manager remove_bundle target=dsh-stock-tracker` 再装新的 tgz。
注意 profile 的 lockfile 记着 tgz 路径，所以这个 tarball 别删。装完（以及改过 `client.js`
之后）要重启桌面应用：Client 半的模块图在启动时装配，刷新页面未必够。

**开发迭代**（改完只需重载插件，不用重打包）：用软链方式装

```
plugin_manager install_bundle target="E:/DSH-Plugin/dsh-stock-tracker"
```

软链装的话，改 `index.js` / `lib/*.js` 后要么重新 enable 插件，要么重启 Host 才生效；只改
`README.md`、`locale/`、`icon.svg` 这类非运行时代码不影响已加载的 tool。

### 一个容易踩的坑：`peerDependencies`

运行时会为插件把 `@deepseek-ai/*` 解析到 DSH 安装目录里的实现。**软链安装的插件**只有在
自己的 `package.json` 里把用到的宿主包声明为 `peerDependencies` 时才会走这条解析路径：

```json
"peerDependencies": {
  "@deepseek-ai/dsh-tools": "*"
}
```

漏了这条，软链安装时启动会报 `Cannot find package '@deepseek-ai/dsh-tools' imported from ...index.js`
（profile 的 `node_modules` 里没有这些包，它们是打包在 `app.asar` 里的）。pnpm 对软链安装会给出
一条 "will not resolve the peer dependencies" 的警告，这里可以忽略——宿主包本来就不该被安装到
profile 里。

装在 profile 内部（tarball / registry 安装）的副本走的是另一条解析路径，不声明 peer 也能跑，
但保留这条声明无害，两种安装方式通用。

跑测试（不联网、不碰真实台账；页面用假的 React / fetch 驱动）：

```bash
npm test   # ledger 19 + client 24 + route 19 + scan 14
```

## 推荐页怎么刷新

**什么时候会重新取数**

| 触发 | 动作 |
| --- | --- |
| 首次打开「推荐」tab | 立刻 `POST /api/dsh-stock-tracker/scan` |
| 点顶栏「刷新」 | 同上（按钮文案变「刷新中…」，旧表格继续显示，拿到新结果才替换） |
| 切换「只看未持仓」 | 带 `exclude_held` 重取 |
| 加仓 / 减仓 / 清仓 / 编辑成功 | 自动重取推荐与持仓（持仓变了，徽章要跟着变） |

**一次扫描的四段**（2026-12 实测，20 只主板候选）

| 阶段 | 内容 | 冷启动 | 命中缓存 |
| --- | --- | --- | --- |
| 候选池 | 新浪涨幅榜 + 成交额榜，合并去重、只留主板 | ~0.6s | 同 |
| 外盘 | 东财 ulist（道指/纳指/标普/恒指/日经） | ~0.8s | 同 |
| 逐股明细 | 日线（腾讯→新浪→东财）、资金流、公告、财报、快照，4 只并发 | ~2–15s | 跳过 |
| 打分排序 | 横截面因子 + 事件 + 外盘，纯内存 | <100ms | <100ms |

冷启动慢在「逐股明细」：每只股票 5 个接口，腾讯 WAF 回 501 时还会重试一次再回退新浪。实测冷 2.8s（腾讯被冷却时）/ 15.9s（多次超时），温 0.18s。

**缓存（内存 + 磁盘两层）**

逐股明细按代码缓存，默认 10 分钟（设置项 `cacheTtlMs`，0 = 关闭缓存，最大 1 小时）：

- 价格不缓存 —— 候选的现价每次扫描都来自新浪榜单，所以「刷新」看到的价位与涨跌幅永远是新的
- 日线 / 资金流 / 公告 / 财报 / 快照缓存 —— 这些 10 分钟内几乎不变，重扫直接复用
- 成功的块同时写入 `~/.dsh/stock-tracker/cache/<key>.json`，**重启应用后第一次扫描也能秒开**（实测：进程内 0.18s，重启后首个扫描 1.7s，全冷 16.9s）
- 读取顺序 内存 → 磁盘 → 网络；过期文件既不会被当作命中，也会在写入 20 次后自动清理一次
- 并发请求共享同一次 in-flight 拉取；失败的请求不缓存也不落盘，下次扫描会重试
- 腾讯日线被 WAF 拒绝后会进入 10 分钟冷却，期间直接走新浪，不再每只票都撞一次 501
- 缓存目录跟随台账位置（`DSH_STOCK_TRACKER_LEDGER` 的同级 `cache/`），测试因此不会污染真实缓存



逐股明细按代码缓存，默认 10 分钟（设置项 `cacheTtlMs`，0 = 关闭缓存，最大 1 小时）：

- 价格不缓存 —— 候选的现价每次扫描都来自新浪榜单，所以「刷新」看到的价位与涨跌幅永远是新的
- 日线 / 资金流 / 公告 / 财报 / 快照缓存 —— 这些 10 分钟内几乎不变，重扫直接复用
- 并发请求共享同一次 in-flight 拉取；失败的请求不缓存，下次扫描会重试
- 腾讯日线被 WAF 拒绝后会进入 10 分钟冷却，期间直接走新浪，不再每只票都撞一次 501

## 推荐页分页

推荐表按每页 10 行分页（表脚「上一页／第 X/Y 页 · 共 N 只／下一页」）；重新扫描或切换「只看未持仓」会回到第 1 页，因为排序变了，旧页码没有意义。

## 建议标识

推荐表和持仓表的每一行都带一个建议徽章，规则与 `/analyze` 完全同一套（`lib/decide.js`，scanner 与 analyzer 共用）：

| 徽章 | 含义 | 行内表现 |
| --- | --- | --- |
| 建议建仓 | 空仓且评分够格 | 品牌色 10% 底 + 左侧 3px 实色竖条 + 加粗 |
| 建议加仓 | 已持仓且趋势/资金支持 | 同上 |
| 持有观察 / 观察 | 不急着动 | 无底色 |
| 建议减仓 | 趋势或资金掉分 | 警示色 8% 底 + 3px 竖条 |
| 建议清仓 | 跌破止损或评分过低 | 亏损色 10% 底 + 3px 竖条 |

持仓行的徽章由页面进入时对每只持仓各调一次 `/analyze` 得到，因此和点开行看到的面板结论永远一致；推荐行的徽章随扫描结果一起返回（`candidate.action / action_label / action_tone / action_confidence / action_reason`）。

## 实时分析规则

`lib/analyze.js` 把五维打分（资金、趋势、催化、业绩、外盘各 0–2 分）折叠成一条可执行结论，每条都带 why：

| 条件（按优先级） | 结论 | 置信度 |
| --- | --- | --- |
| 现价 ≤ 止损（持仓为成本 × 0.93） | 清仓 | 0.9 |
| 浮亏 ≤ -5% 且趋势或资金为 0 | 清仓 | 0.75 |
| 五维合计 ≤ 3 | 清仓 | 0.65 |
| 趋势 = 0 且资金 = 0 | 减仓 | 0.6 |
| 趋势 = 2 且资金 = 2（合计 ≥ 7） | 已持仓：加仓；未持仓：建仓 | 0.8 |
| 合计 ≤ 5 且浮盈 ≥ 10% | 减仓 | 0.55 |
| 合计 ≥ 6 | 持有观察 | 0.5 |
| 其余 | 观察 | 0.4 |

页面与 `POST /analyze` 共用同一份代码，所以页面上的结论就是 agent 会拿到的结论。

### 做T方案（只对已持仓给）

`buildTPlan()` 用实时价与最近 5 根日线的平均振幅构造一档高抛 / 一档低吸：

- 振幅 `swing = clamp(近 5 日 (high − low) / close 的均值, 1.2%, 6%)`，高抛价 = 现价 × (1 + swing/2)，低吸价 = 现价 × (1 − swing/2)。
- 建议只用底仓的 1/3 做 T，底仓不动；做 T 只降成本，不改方向判断。
- 收盘价跌破止损（成本 × 0.93）就按纪律清仓，不做 T。
- 明确写出「突破高抛价不回头只是少赚，不会伤本金」，避免把做 T 变成追涨。

## 状态机落库（0.24.0）

每天扫描完把候选写进 `~/.dsh/stock-tracker/recommendations.json`（与台账同目录），只留最近 30 天、同一天重复扫描覆盖。下一次扫描会拿今天的档位和上一次快照比，给每行标 `status_change`：`new` 新增 / `up` 升级 / `down` 降级 / `same` 维持。页面「状态」列第二行会显示这个标记，数据质量不是 `ok` 的行另外跟一个「存疑」。

这样「状态」不再是刷新一次变一次的瞬时值，而是有历史可对比的留痕。

## 复盘闭环（0.22.0）

评分好不好，不能只看当天排出来像不像样——要看它说过「可以建仓」的那些票后来涨了没有。

- 每次 `stock_scan` 跑完，把 **tier = open** 的候选追加到 `~/.dsh/stock-tracker/scan-history.jsonl`（一行一条：日期、代码、名称、评分、建议试仓价、止损价、行业）。写入失败只记 `warnings`，不影响扫描。
- `stock_review`（和页面同一个方法）读这份记录，用日线回看 `horizon` 个交易日的收盘价，算出每条的前向收益 `forward_pct`，再汇总命中率、平均收益、平均盈利/亏损、盈亏比、最好/最差。
- 样本还不足 horizon 天的记录标 `note`，不给假数字；没有记录时 `count` 为 0、`win_rate` 为 `null`，而不是 0%。
- 只记建仓档是刻意的：观察档、弱观察档本来就不主张买，把它们算进胜率等于替模型刷分。

## 产业链对标（0.22.0）

外盘维度过去拿「纳指、标普、恒生、日经」的平均涨跌代表所有个股，这和银行股没什么关系。

- `lib/sector-map.js` 把行业映射到能对得上的外盘标的：半导体 → 英伟达 / 超威 / 美光 / 阿斯麦 / 德州仪器；通信设备 → Lumentum / 英伟达；元件（PCB、覆铜板）→ 德州仪器 / Lumentum。
- 有映射时，外盘分改用对标标的的平均涨跌（同一把 2/1/0 尺子），并在候选的 `global_source` 里写「产业链：半导体」；没有映射就明确回落「大盘均值」，不假装是产业链分。
- 接口失败只记 `warnings` 并回落到大盘均值——不会因为一个可选接口挂掉就把所有票判成 0 分。
