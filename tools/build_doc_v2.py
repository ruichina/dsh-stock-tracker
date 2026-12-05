"""生成 v2 优化文档：把原诊断与 0.21.1 的真实实现对齐，并给出修正后的建议。"""
from docx import Document
from docx.shared import Pt, Cm
from docx.oxml.ns import qn

OUT = r"E:\DSH-Plugin\个股扫描指标体系诊断与优化建议-v2.docx"

doc = Document()

# 中文字体：python-docx 需要显式设置 eastAsia，否则中文会落到默认字体
style = doc.styles["Normal"]
style.font.name = "Microsoft YaHei"
style.font.size = Pt(10.5)
style.element.rPr.rFonts.set(qn("w:eastAsia"), "Microsoft YaHei")

def para(text, bold=False, size=None):
    p = doc.add_paragraph()
    run = p.add_run(text)
    run.bold = bold
    if size:
        run.font.size = Pt(size)
    return p

doc.add_heading("个股扫描指标体系诊断与优化建议（v2）", level=0)
para("对照版本：dsh-stock-tracker 0.21.1（2026-12-05）。v1 由截图与样例归纳，本文把每条建议对回真实实现：已落地的标注版本与验证数据，未落地的说明卡点与改法。", size=9)

doc.add_heading("一、诊断结论（修订）", level=1)
para("v1 的五个方向成立，但其中三条在 v1 落笔时已经过期：止损早已不是固定 −6%，权重早已不是五维等权，样本过滤也早已不是只看双创。按 0.21.1 的实测，真正还欠的是三件事：")
for line in [
    "业绩维度仍缺扣非、环比与估值分位——高增长配高估值的票现在会被当成优质标的；",
    "外盘仍用五大指数均值代表所有个股，没有产业链映射；",
    "复盘闭环完全没有：推荐、价位、后续走势都没有留痕，权重只能靠一次性的 IC 校准。",
]:
    p = doc.add_paragraph(line, style="List Bullet")

doc.add_heading("二、逐条对照：v1 建议 vs 0.21.1 实现", level=1)
rows = [
    ("维度加权（0.30/0.25/0.20/0.15/0.10，折 10 分制）", "0.18.0 已实现，weightedScore × 5", "已落地"),
    ("外盘弱势 −1、减持/问询/解禁封顶 5 分", "0.18.0 已实现，公告窗口 0.20.0 起为 30 天", "已落地"),
    ("催化分级：回购/业绩预告满分，普通公告最多 1 分", "0.18.0 已实现；0.20.0 起「回购预案」不再算强催化", "已落地"),
    ("≥8 建仓 / 6.5–7.9 观察待回踩 / 5–6.4 弱观察 / <5 剔除", "0.18.0 已实现 tierFor()，每档带 trigger", "已落地"),
    ("价位锚定 MA/前高前低/平台", "0.19.1 已实现 buildLadder()，每档带 anchors 文案", "已落地"),
    ("止损改用 ATR(14) 1.5–2 倍", "0.19.1 已实现：min(平台下沿×0.99, 现价−2×ATR)，限 4%–14%", "已落地"),
    ("移动止损：浮盈 5% 上移成本线、10% 跟 MA10", "0.19.1 已实现 buildStopPlan()，区分建仓/持仓两套口径", "已落地"),
    ("仓位建议（试仓 1–2 成、单票封顶 3 成）", "0.19.1 已实现 sizingFor()，随档位下发", "已落地"),
    ("现价距试仓价 <1.5% 提示不追、>8% 提示走弱", "0.19.1 已实现 distance_note", "已落地"),
    ("资金多日趋势 + 大单占比 + 价资背离", "0.20.2 已实现 capitalTrend()，占比取 fflow 大单/超大单列", "已落地"),
    ("量能结构 + RSI 顶背离", "0.20.2 已实现 volumeStructure()/divergenceOf()，命中 −0.4", "已落地"),
    ("样本过滤补 ST/次新/一字板/高位/低流动性", "0.21.1 已实现 rejectionFor()，实测今日剔除 3 只「近 20 日涨幅>60%」", "已落地"),
    ("数据源降级时标注「数据存疑」不进建仓建议", "0.21.1 已实现 data_quality，缺日线才判存疑", "已落地"),
    ("状态机（待触发/已回踩/已破位/已止盈/已止损）", "0.21.1 已给出 Host 侧 status 字段，未落库、未上前端", "部分"),
    ("业绩：扣非、环比、业绩预告方向、估值分位", "未实现：需换 F10 字段口径与长周期估值序列", "未落地"),
    ("外盘：按产业链映射对应标的", "未实现：需要一张行业→外盘标的的映射表", "未落地"),
    ("复盘闭环：留痕命中率、回测回调权重", "未实现：需要新增一份历史记录文件与统计命令", "未落地"),
]
table = doc.add_table(rows=1, cols=3)
table.style = "Light Grid"
head = table.rows[0].cells
for cell, text in zip(head, ("v1 建议", "0.21.1 现状", "状态")):
    cell.text = text
    cell.paragraphs[0].runs[0].bold = True
for item in rows:
    cells = table.add_row().cells
    for cell, text in zip(cells, item):
        cell.text = text
table.columns[0].width = Cm(6.2)
table.columns[1].width = Cm(7.6)
table.columns[2].width = Cm(2.0)

doc.add_heading("三、对 v1 的修正", level=1)
for title, body in [
    ("「外盘不应与趋势资金同权」这句结论需要更正",
     "v1 写的时候权重还是五维等权（各 2 分）；现在外盘权重已经是 0.10，且外盘 0 分会额外 −1。真正的问题不是权重，而是口径：用五大指数均值代替所有个股，半导体和白酒拿到同一个外盘分。要解决得做产业链映射，而不是再压权重。"),
    ("「止损集中在 −6%」已不成立，但要区分两套口径",
     "建仓止损现在由 min(平台下沿×0.99, 现价−2×ATR) 决定，并限制在 4%–14%；持仓止损是另一套：硬止损成本×0.93，浮盈 5% 上移到成本线，浮盈 10% 跟 MA10 与成本线孰高。ATR 只决定新仓止损，不会把已开仓的止损松掉（这一条踩过坑，已用测试锁住）。"),
    ("「样本过滤再接再厉」已经落地，且顺序很重要",
     "过滤放在打分之后、进列表之前：先用 ST/次新/一字板/涨幅>60%/成交额<2 亿五道闸门剔除，再按 5 分下限筛，最后才截断条数。否则会先把栏位占满再剔，导致列表不足。"),
    ("「14 天窗口」已经改成 30 天，且回购要分预案与实施",
     "只写「回购预案」没有进展/实施/注销的公告，不再算强催化，最多 1 分——这是 0.20.0 补的，v1 只提了方向没给判定口径。"),
]:
    doc.add_heading(title, level=2)
    para(body)

doc.add_heading("四、v2 新增建议（按优先级）", level=1)
for title, body in [
    ("P0 复盘闭环：先留痕，再谈回调权重",
     "每次扫描把「建仓档」候选写一行到 ~/.dsh/stock-tracker/history-scan.jsonl：{date, code, score, tier, trial, stop, price_at_scan}。之后用 stock_review 命令回看 5/10 日收益，统计各档命中率、盈亏比、最大回撤。权重调整只认这份统计，不认主观拍定。只记建仓档的理由是样本干净：弱观察档本来就告诉你不买。"),
    ("P1 业绩补三件事：扣非、环比、业绩预告方向",
     "F10 的 MAINFINADATA 里已有字段可换：扣非净利（KCFJCXSYJLR）、营收/净利环比（可用相邻两期比值算）、业绩预告（RPT_PUBLIC_OP_NEWPREDICT）。估值分位要 PE/PB 的 3 年历史，建议单独存一份日频估值序列，避免每次扫描重拉。"),
    ("P1 外盘按产业链映射",
     "先做你实际会看的四个板块：半导体→费城半导体（SOX）/英伟达/AMD，元件与 PCB→台股 PCB 龙头或 SOX，通信设备→美股光模块（COHR/LITE），白酒→消费指数或茅指数。映射表放 lib/sector-map.js，按行业名匹配，匹配不到才回落到大盘均值，并在结果里标注「使用了大盘均值」。"),
    ("P2 状态机落库与前端",
     "现在 status 是每次扫描现算的（待触发/已回踩/已突破/已止盈/已止损），没有时间戳。落库方案：status.json 以 code 为键记 {status, since, price}，状态变化才更新，前端「状态」列直接读它，复盘时就能知道「什么时候回踩、回踩时多少钱」。"),
    ("P2 前端两列",
     "建议列补 status 文案、数据列补 data_quality 徽章（存疑票描边为告警色）。这两项是 Client 半改动，需要重启应用才可见。"),
]:
    doc.add_heading(title, level=2)
    para(body)

doc.add_heading("五、验收清单", level=1)
for line in [
    "五维加权折算 10 分制：weightedScore 单测通过，总分恒在 0–10。",
    "档位与动作绑定：同一套 tierFor 同时供主表徽章与明细结论，禁止两处各自判断。",
    "价位锚定：每档都有 anchors 文案，止损落在 4%–14% 区间，高波动票的止损不窄于低波动票（有测试）。",
    "建仓/持仓两套止损：持仓浮盈 5%/10% 时止损上移，且永不低于硬止损。",
    "资金与量能：资金占比取大单+超大单列，量能结构在缺 volume 字段时回落到成交额。",
    "样本过滤：ST/次新/一字板/涨幅>60%/成交额<2 亿，剔除数量与原因进 counts.rejected_reasons。",
    "数据存疑：缺日线的票不进建仓档，trigger 里写明降级原因。",
]:
    doc.add_paragraph(line, style="List Bullet")

doc.add_heading("六、边界说明", level=1)
para("本文的阈值（0.30/0.25/0.20/0.15/0.10、8/6.5/5 分档、4%–14% 止损带、2 亿成交额门槛）是当前实现的取值，不是普适最优；它们需要用复盘统计校准。文中引用的涨跌与价格来自 2026-12-05 的实测扫描，不构成投资建议。")

doc.save(OUT)
print("saved", OUT)
