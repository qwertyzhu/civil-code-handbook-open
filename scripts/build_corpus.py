#!/usr/bin/env python3
"""
构建《大民商法实务研习体系》全量离线知识图谱数据包 `public/data/corpus.json`：
1. 核心主干：《中华人民共和国民法典》7编及附则（1-1260条完整解构）
2. 配套司法解释与民商事/程序关联法全库（40部现行有效法律、行政法规与最高法司法解释全本逐条收录）
3. 三层跨法域双向映射：
   - 条文级精准司法解释同屏挂接
   - 跨法域单行法与诉讼证据法（新公司法/破产法/合伙企业法/消法/电商法/个保法/知产三法/民诉法及证据规定）同屏联动
   - 1260条 100% 编章级必读配套法规全书导航矩阵（彻底消除单看民法典条文的孤立感）
"""
from __future__ import annotations

import json
import re
import urllib.parse
from collections import defaultdict
from pathlib import Path

from curated_practice_data import (
    CLAIM_SANDBOX_CASES,
    CONTRACT_REDLINE_CLINICS,
    CURATED_TITLES,
    DEEP_PRACTICE_GUIDES,
    SEED_FLASHCARDS,
    THEMATIC_ROUTES,
)

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"
OUT_DIR = ROOT / "public" / "data"

CN_DIGIT = {
    "零": 0, "〇": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4,
    "五": 5, "六": 6, "七": 7, "八": 8, "九": 9,
}
CN_UNIT = {"十": 10, "百": 100, "千": 1000}


def cn_to_int(s: str) -> int:
    s = s.strip()
    if s.isdigit():
        return int(s)
    total = 0
    current = 0
    for ch in s:
        if ch in CN_DIGIT:
            current = CN_DIGIT[ch]
        elif ch in CN_UNIT:
            unit = CN_UNIT[ch]
            if current == 0:
                current = 1
            total += current * unit
            current = 0
    return total + current


BOOK_SPECS = [
    ("book-1", "第一编 总则", "总则.md"),
    ("book-2", "第二编 物权", "物权编.md"),
    ("book-3", "第三编 合同", "合同编.md"),
    ("book-4", "第四编 人格权", "人格权编.md"),
    ("book-5", "第五编 婚姻家庭", "婚姻家庭编.md"),
    ("book-6", "第六编 继承", "继承编.md"),
    ("book-7", "第七编 侵权责任", "侵权责任编.md"),
    ("book-8", "附则", "附则.md"),
]

# 40 部大民法体系配套司法解释、单行法与诉讼程序规范规格表
# (doc_id, category, group_kind['interp'|'law'|'proc'], short_title, doc_no, rel_path, official_url, related_books, overview, default_civil_range)
COMPANION_DOC_SPECS = [
    # ====== 一、民法典直属综合司法解释 (9部) ======
    ("shijian_2020", "民法典直属综合司解", "interp", "民法典时间效力规定", "法释〔2020〕15号",
     "司法解释/最高人民法院关于适用《民法典》时间效力的若干规定(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff80808177e757ac017800561d541abb&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E9%80%82%E7%94%A8%E3%80%8A%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E6%B0%91%E6%B3%95%E5%85%B8%E3%80%8B%E6%97%B6%E9%97%B4%E6%95%88%E5%8A%9B%E7%9A%84%E8%8B%A5%E5%B9%B2%E8%A7%84%E5%AE%9A",
     ["第一编 总则", "附则"], "界定2021年1月1日前后跨期法律事实溯及适用与有利溯及规则", (1, 12)),
    ("zongze_2022", "民法典直属综合司解", "interp", "民法典总则编解释", "法释〔2022〕6号",
     "司法解释/最高人民法院关于适用《民法典》总则编若干问题的解释(2022-02-24).md", "https://flk.npc.gov.cn/detail?id=ff80818181cdceb30181d2c0af9e2339&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E9%80%82%E7%94%A8%E3%80%8A%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E6%B0%91%E6%B3%95%E5%85%B8%E3%80%8B%E6%80%BB%E5%88%99%E7%BC%96%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第一编 总则"], "细化监护、宣告失踪死亡、意思表示、重大误解欺诈、无权与表见代理、正当防卫与诉讼时效", (1, 204)),
    ("wuquan_2020", "民法典直属综合司解", "interp", "民法典物权编解释（一）", "法释〔2020〕24号",
     "司法解释/最高人民法院关于适用《民法典》物权编的解释（一）(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff80808177e75f880178006e5ae91ae3&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E9%80%82%E7%94%A8%E3%80%8A%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E6%B0%91%E6%B3%95%E5%85%B8%E3%80%8B%E7%89%A9%E6%9D%83%E7%BC%96%E7%9A%84%E8%A7%A3%E9%87%8A%EF%BC%88%E4%B8%80%EF%BC%89",
     ["第二编 物权"], "不动产登记异议、预告登记、按份共有优先购买权及善意取得重大过失认定标准", (205, 322)),
    ("danbao_2020", "民法典直属综合司解", "interp", "民法典担保制度解释", "法释〔2020〕28号",
     "司法解释/最高人民法院关于适用《民法典》有关担保制度的解释(2020-12-31).md", "https://flk.npc.gov.cn/detail?id=ff80808177e757ac01780077d2291b77&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E9%80%82%E7%94%A8%E3%80%8A%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E6%B0%91%E6%B3%95%E5%85%B8%E3%80%8B%E6%9C%89%E5%85%B3%E6%8B%85%E4%BF%9D%E5%88%B6%E5%BA%A6%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第二编 物权", "第三编 合同"], "贯通公司对外担保决议审查、一般保证期间、混合担保、动产抵押、让与担保、所有权保留与保理", (386, 457)),
    ("hetong_tongze_2023", "民法典直属综合司解", "interp", "民法典合同编通则解释", "法释〔2023〕13号",
     "司法解释/最高人民法院关于适用《民法典》合同编通则若干问题的解释(2023-12-04).md",
     "https://gongbao.court.gov.cn/Details/f4722cf61c92a585f04b2ecd334f5b.html",
     ["第三编 合同", "第一编 总则"], "商事办案最核心司解：预约合同、格式条款、阴阳合同效力、以物抵债、情势变更、代位撤销、解除与违约金130%规则", (463, 594)),
    ("hunyin_1_2020", "民法典直属综合司解", "interp", "民法典婚姻家庭编解释（一）", "法释〔2020〕22号",
     "司法解释/最高人民法院关于适用《民法典》婚姻家庭编的解释（一）(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff80808177e75f880178006736f21aaf&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E9%80%82%E7%94%A8%E3%80%8A%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E6%B0%91%E6%B3%95%E5%85%B8%E3%80%8B%E5%A9%9A%E5%A7%BB%E5%AE%B6%E5%BA%AD%E7%BC%96%E7%9A%84%E8%A7%A3%E9%87%8A%EF%BC%88%E4%B8%80%EF%BC%89",
     ["第五编 婚姻家庭"], "覆盖无效可撤销婚姻、夫妻共同财产与共同债务、子女抚养、离婚损害赔偿全流程规则", (1040, 1121)),
    ("hunyin_2_2025", "民法典直属综合司解", "interp", "民法典婚姻家庭编解释（二）", "法释〔2025〕1号",
     "司法解释/最高人民法院关于适用《民法典》婚姻家庭编的解释（二）(2025-01-15).md",
     "https://gongbao.court.gov.cn/Details/f1c5234ac6688dfb149449142d53ab.html",
     ["第五编 婚姻家庭"], "2025新规：聚焦父母为子女婚配出资购房分割、夫妻间房产加名给予、假离婚逃债撤销与直播打赏", (1062, 1092)),
    ("jicheng_1_2020", "民法典直属综合司解", "interp", "民法典继承编解释（一）", "法释〔2020〕23号",
     "司法解释/最高人民法院关于适用《民法典》继承编的解释（一）(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff80808177e75f880178006a30861ac3&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E9%80%82%E7%94%A8%E3%80%8A%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E6%B0%91%E6%B3%95%E5%85%B8%E3%80%8B%E7%BB%A7%E6%89%BF%E7%BC%96%E7%9A%84%E8%A7%A3%E9%87%8A%EF%BC%88%E4%B8%80%EF%BC%89",
     ["第六编 继承"], "细化代位继承、转继承、各类遗嘱形式要件、遗赠扶养协议及遗产分割诉讼程序", (1122, 1163)),
    ("qinquan_1_2024", "民法典直属综合司解", "interp", "民法典侵权责任编解释（一）", "法释〔2024〕12号",
     "司法解释/最高人民法院关于适用《民法典》侵权责任编的解释（一）(2024-09-25).md",
     "https://gongbao.court.gov.cn/Details/aa5ef432ac259517b12a6756c1a0eb.html",
     ["第七编 侵权责任"], "2024新规：明确监护人责任、工作人员职务侵权追偿、劳务派遣与承揽致害、安保补充责任及缺陷产品/高空抛物", (1164, 1258)),

    # ====== 二、合同/物权/人格权/侵权专项司法解释 (16部) ======
    ("maimai_2020", "民商事专项司法解释", "interp", "买卖合同纠纷司法解释", "法释〔2020〕17号",
     "司法解释/最高人民法院关于审理买卖合同纠纷案件适用法律问题的解释(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff808181799def980179b09685cf1802&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E4%B9%B0%E5%8D%96%E5%90%88%E5%90%8C%E7%BA%A0%E7%BA%B7%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第三编 合同"], "送货单无合同成立认定、一物数卖履行顺位、标的物检验质量异议期、所有权保留与违约可得利益扣减", (595, 647)),
    ("shangpinfang_2020", "民商事专项司法解释", "interp", "商品房买卖合同司法解释", "法释〔2020〕17号",
     "司法解释/最高人民法院关于审理商品房买卖合同纠纷案件适用法律若干问题的解释(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff808181799def980179b09c45801846&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E5%95%86%E5%93%81%E6%88%BF%E4%B9%B0%E5%8D%96%E5%90%88%E5%90%8C%E7%BA%A0%E7%BA%B7%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第三编 合同", "第二编 物权"], "商品房销售广告要约认定、预售许可效力、面积误差、逾期交房办证违约金及按揭贷款连带解除", (595, 647)),
    ("minjian_jiedai_2020", "民商事专项司法解释", "interp", "民间借贷司法解释", "法释〔2020〕17号",
     "司法解释/最高人民法院关于审理民间借贷案件适用法律若干问题的规定(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff808181799df4000179b0988b7717e5&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E6%B0%91%E9%97%B4%E5%80%9F%E8%B4%B7%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%84%E5%AE%9A",
     ["第三编 合同"], "借贷成立举证、套取金融机构贷款转贷无效、企业间拆借效力、4倍LPR利率保护上限与砍头息核算", (667, 680)),
    ("fangwuzulin_2020", "民商事专项司法解释", "interp", "城镇房屋租赁合同司法解释", "法释〔2020〕17号",
     "司法解释/最高人民法院关于审理城镇房屋租赁合同纠纷案件具体应用法律若干问题的解释(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff808181799df4000179b08eafc8176e&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E5%9F%8E%E9%95%87%E6%88%BF%E5%B1%8B%E7%A7%9F%E8%B5%81%E5%90%88%E5%90%8C%E7%BA%A0%E7%BA%B7%E6%A1%88%E4%BB%B6%E5%85%B7%E4%BD%93%E5%BA%94%E7%94%A8%E6%B3%95%E5%BE%8B%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第三编 合同"], "无建设规划许可租赁无效、装饰装修附合残值分担、一房数租顺位、次承租人代偿抗辩与优先购买权", (703, 734)),
    ("rongzizulin_2020", "民商事专项司法解释", "interp", "融资租赁合同司法解释", "法释〔2020〕17号",
     "司法解释/最高人民法院关于审理融资租赁合同纠纷案件适用法律问题的解释(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff808181799df6140179b09b45d92b5e&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E8%9E%8D%E8%B5%84%E7%A7%9F%E8%B5%81%E5%90%88%E5%90%8C%E7%BA%A0%E7%BA%B7%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第三编 合同"], "名为融资租赁实为借贷识别（无真实租赁物/低值高卖）、收回租赁物与残值清算规则", (735, 760)),
    ("jiangong_1_2020", "民商事专项司法解释", "interp", "建设工程施工合同解释（一）", "法释〔2020〕25号",
     "司法解释/最高人民法院关于审理建设工程施工合同纠纷案件适用法律问题的解释（一）(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff80808177e757ac0178006f0efe1b55&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E5%BB%BA%E8%AE%BE%E5%B7%A5%E7%A8%8B%E6%96%BD%E5%B7%A5%E5%90%88%E5%90%8C%E7%BA%A0%E7%BA%B7%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%A3%E9%87%8A%EF%BC%88%E4%B8%80%EF%BC%89",
     ["第三编 合同"], "挂靠转包非法分包无效、黑白合同结算基准、实际施工人突破合同相对性及18个月工程价款优先受偿权", (788, 808)),
    ("jishuhetong_2020", "民商事专项司法解释", "interp", "技术合同纠纷司法解释", "法释〔2020〕18号",
     "司法解释/最高人民法院关于审理技术合同纠纷案件适用法律若干问题的解释(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff808181799df6140179ad1612e52172&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E6%8A%80%E6%9C%AF%E5%90%88%E5%90%8C%E7%BA%A0%E7%BA%B7%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第三编 合同"], "职务技术成果界定、委托与合作开发专利申请权、技术转让许可实施范围及非法垄断技术无效认定", (843, 887)),
    ("wangluoxiaofei_2022", "民商事专项司法解释", "interp", "网络消费纠纷规定（一）", "法释〔2022〕8号",
     "司法解释/最高人民法院关于审理网络消费纠纷案件适用法律若干问题的规定（一）(2022-03-01).md", "https://flk.npc.gov.cn/detail?id=ff80818181cdd7a70181d65a7e48303f&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E7%BD%91%E7%BB%9C%E6%B6%88%E8%B4%B9%E7%BA%A0%E7%BA%B7%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%84%E5%AE%9A%EF%BC%88%E4%B8%80%EF%BC%89",
     ["第三编 合同", "第七编 侵权责任"], "拆封不影响七日无理由退货、刷单虚构流量合同无效、直播带货平台与主播连带/补充责任", (491, 617)),
    ("qufensuoyou_2020", "民商事专项司法解释", "interp", "建筑物区分所有权司法解释", "法释〔2020〕19号",
     "司法解释/最高人民法院关于审理建筑物区分所有权纠纷案件适用法律若干问题的解释(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff808181799df6140179b092ef2d2af9&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E5%BB%BA%E7%AD%91%E7%89%A9%E5%8C%BA%E5%88%86%E6%89%80%E6%9C%89%E6%9D%83%E7%BA%A0%E7%BA%B7%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第二编 物权"], "专有与共有部分界定、住改商利害关系业主一票否决、车位首先满足业主需要及外墙屋顶共有收益归属", (271, 287)),
    ("renlianshibie_2021", "民商事专项司法解释", "interp", "人脸识别处理个人信息规定", "法释〔2021〕15号",
     "司法解释/最高人民法院关于审理使用人脸识别技术处理个人信息相关民事案件适用法律若干问题的规定(2021-07-27).md", "https://flk.npc.gov.cn/detail?id=ff8081817b96971c017b9bbbb82913ea&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E4%BD%BF%E7%94%A8%E4%BA%BA%E8%84%B8%E8%AF%86%E5%88%AB%E6%8A%80%E6%9C%AF%E5%A4%84%E7%90%86%E4%B8%AA%E4%BA%BA%E4%BF%A1%E6%81%AF%E7%9B%B8%E5%85%B3%E6%B0%91%E4%BA%8B%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%84%E5%AE%9A",
     ["第四编 人格权", "第七编 侵权责任"], "商场小区强制刷脸侵权认定、单独同意原则、物业门禁替代验证方式及维权合理律师费支持", (1032, 1039)),
    ("wangluorenshen_2020", "民商事专项司法解释", "interp", "利用网络侵害人身权益规定", "法释〔2020〕17号",
     "司法解释/最高人民法院关于审理利用信息网络侵害人身权益民事纠纷案件适用法律若干问题的规定(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff808181799df6140179b094a0622b0f&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E5%88%A9%E7%94%A8%E4%BF%A1%E6%81%AF%E7%BD%91%E7%BB%9C%E4%BE%B5%E5%AE%B3%E4%BA%BA%E8%BA%AB%E6%9D%83%E7%9B%8A%E6%B0%91%E4%BA%8B%E7%BA%A0%E7%BA%B7%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%84%E5%AE%9A",
     ["第四编 人格权", "第七编 侵权责任"], "网络侵权管辖、要求平台披露后台侵权用户实名信息诉请、转载过错认定与网络水军连带责任", (1194, 1197)),
    ("jingshensunhai_2020", "民商事专项司法解释", "interp", "民事侵权精神损害赔偿解释", "法释〔2020〕17号",
     "司法解释/最高人民法院关于确定民事侵权精神损害赔偿责任若干问题的解释(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff808181799df6140179abacd81117d3&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E7%A1%AE%E5%AE%9A%E6%B0%91%E4%BA%8B%E4%BE%B5%E6%9D%83%E7%B2%BE%E7%A5%9E%E6%8D%9F%E5%AE%B3%E8%B5%94%E5%81%BF%E8%B4%A3%E4%BB%BB%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第四编 人格权", "第七编 侵权责任"], "精神损害抚慰金适用范围（含死者人格利益、具有人身意义的特定物灭失）及酌定六要素", (1183, 1183)),
    ("caili_2024", "民商事专项司法解释", "interp", "审理涉彩礼纠纷规定", "法释〔2024〕1号",
     "司法解释/最高人民法院关于审理涉彩礼纠纷案件适用法律若干问题的规定(2024-01-17).md", "https://flk.npc.gov.cn/detail?id=ff8081818e750bc6018e88e936a263ea&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E6%B6%89%E5%BD%A9%E7%A4%BC%E7%BA%A0%E7%BA%B7%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%84%E5%AE%9A",
     ["第五编 婚姻家庭"], "2024新规：区分彩礼与恋爱节日赠与（520/1314红包）、已登记但共同生活短暂及未登记同居彩礼返还裁量规则", (1042, 1042)),
    ("rensun_2022", "民商事专项司法解释", "interp", "人身损害赔偿司法解释", "法释〔2022〕14号",
     "司法解释/最高人民法院关于审理人身损害赔偿案件适用法律若干问题的解释(2022-04-24).md", "https://flk.npc.gov.cn/detail?id=ff80818181d823c50181ffd1b39b5e54&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E4%BA%BA%E8%BA%AB%E6%8D%9F%E5%AE%B3%E8%B5%94%E5%81%BF%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第七编 侵权责任"], "医疗费、误工费、护理费、营养费、被扶养人生活费及城乡统一残疾/死亡赔偿金精算公式", (1179, 1187)),
    ("yiliaosunhai_2020", "民商事专项司法解释", "interp", "医疗损害责任司法解释", "法释〔2020〕17号",
     "司法解释/最高人民法院关于审理医疗损害责任纠纷案件适用法律若干问题的解释(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff808181799df4000179b0a6f0ae1888&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E5%8C%BB%E7%96%97%E6%8D%9F%E5%AE%B3%E8%B4%A3%E4%BB%BB%E7%BA%A0%E7%BA%B7%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第七编 侵权责任"], "诊疗过错与因果关系鉴定、紧急救治、病历伪造篡改过错推定及医疗产品缺陷连带求偿", (1218, 1228)),
    ("daojiao_2020", "民商事专项司法解释", "interp", "道路交通事故损害赔偿解释", "法释〔2020〕17号",
     "司法解释/最高人民法院关于审理道路交通事故损害赔偿案件适用法律若干问题的解释(2020-12-29).md", "https://flk.npc.gov.cn/detail?id=ff808181799def980179b09032ff17a9&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E5%AE%A1%E7%90%86%E9%81%93%E8%B7%AF%E4%BA%A4%E9%80%9A%E4%BA%8B%E6%95%85%E6%8D%9F%E5%AE%B3%E8%B5%94%E5%81%BF%E6%A1%88%E4%BB%B6%E9%80%82%E7%94%A8%E6%B3%95%E5%BE%8B%E8%8B%A5%E5%B9%B2%E9%97%AE%E9%A2%98%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第七编 侵权责任"], "套牌挂靠试乘试驾责任主体、交强险与商业三者险顺位一并赔付、车辆贬值与营运停运损失认定", (1208, 1217)),

    # ====== 三、民商事特别单行法与行政法规 (10部 —— 民法典第11条特别法优先适用) ======
    ("law_company_2023", "民商事关联单行法", "law", "中华人民共和国公司法（2023修订）", "2024-07-01施行",
     "民法商法/公司法(2023-12-29).md", "https://flk.npc.gov.cn/detail?id=ff8081818c9108eb018cb6922f750c07&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E5%85%AC%E5%8F%B8%E6%B3%95",
     ["第一编 总则", "第二编 物权", "第三编 合同"], "营利法人核心特别法：5年认缴限期、催缴失权、加速到期、横向人格否认（第23条）、对外担保决议（第15条）与董监高责任", (57, 95)),
    ("law_partnership_2006", "民商事关联单行法", "law", "中华人民共和国合伙企业法", "现行有效",
     "民法商法/合伙企业法(2006-08-27).md", "https://flk.npc.gov.cn/detail?id=2c909fdd678bf17901678bf63dce034d&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E5%90%88%E4%BC%99%E4%BC%81%E4%B8%9A%E6%B3%95",
     ["第一编 总则", "第三编 合同"], "非法人组织与私募基金LP架构基石：普通合伙无限连带责任、有限合伙人安全港执行事务豁免与退伙除名结算", (102, 108)),
    ("law_bankruptcy_2006", "民商事关联单行法", "law", "中华人民共和国企业破产法", "现行有效",
     "民法商法/企业破产法(2006-08-27).md", "https://flk.npc.gov.cn/detail?id=2c909fdd678bf17901678bf63c7c0343&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E4%BC%81%E4%B8%9A%E7%A0%B4%E4%BA%A7%E6%B3%95",
     ["第一编 总则", "第二编 物权", "第三编 合同"], "商事主体退出与终极债物清偿检验场：管理人待履行合同解除权（第18条）、破产撤销（第31-32条）、取回权与别除权", (69, 73)),
    ("law_consumer_2013", "民商事关联单行法", "law", "中华人民共和国消费者权益保护法", "现行有效",
     "民法商法/消费者权益保护法(2013-10-25).md", "https://flk.npc.gov.cn/detail?id=2c909fdd678bf17901678bf7670606ef&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E6%B6%88%E8%B4%B9%E8%80%85%E6%9D%83%E7%9B%8A%E4%BF%9D%E6%8A%A4%E6%B3%95",
     ["第三编 合同", "第七编 侵权责任"], "B2C合同与侵权特别法：七日无理由退货、耐用商品6个月瑕疵举证倒置、格式条款无效及第55条欺诈退一赔三", (496, 506)),
    ("reg_consumer_2024", "民商事关联单行法", "law", "消费者权益保护法实施条例", "2024-07-01施行",
     "行政法规/消费者权益保护法实施条例(2024-03-15).md", "https://flk.npc.gov.cn/detail?id=ff808181927f09310192c2f4cd777281&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E6%B6%88%E8%B4%B9%E8%80%85%E6%9D%83%E7%9B%8A%E4%BF%9D%E6%8A%A4%E6%B3%95%E5%AE%9E%E6%96%BD%E6%9D%A1%E4%BE%8B",
     ["第三编 合同", "第四编 人格权"], "2024新行政法规：规制大数据杀熟、自动续费提前显著提醒、预付式消费跑路清退与职业索赔恶意投诉边界", (496, 506)),
    ("law_ecommerce_2018", "民商事关联单行法", "law", "中华人民共和国电子商务法", "现行有效",
     "民法商法/电子商务法(2018-08-31).md", "https://flk.npc.gov.cn/detail?id=2c909fdd678bf17901678bf8af050b81&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E7%94%B5%E5%AD%90%E5%95%86%E5%8A%A1%E6%B3%95",
     ["第三编 合同", "第七编 侵权责任"], "衔接民法典第491条电子合同成立与第1195-1197条网络侵权：电商平台审核安保义务与知产恶意投诉双倍赔偿（第42条）", (491, 494)),
    ("law_copyright_2020", "民商事关联单行法", "law", "中华人民共和国著作权法", "2020修正",
     "民法商法/著作权法(2020-11-11).md", "https://flk.npc.gov.cn/detail?id=ff808081752b7d430175e4766bab1557&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E8%91%97%E4%BD%9C%E6%9D%83%E6%B3%95",
     ["第一编 总则", "第三编 合同", "第七编 侵权责任"], "衔接民法典第123条知识产权客体与第1185条惩罚性赔偿：视听作品权属、委托作品归属、信息网络传播权与500万法定赔偿", (123, 123)),
    ("law_trademark_2019", "民商事关联单行法", "law", "中华人民共和国商标法（2019修正）", "2019修正 · 2019-11-01施行",
     "民法商法/商标法(2019-04-23).md", "https://flk.npc.gov.cn/detail?id=ff8080816f135f46016f217645451b35&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E5%95%86%E6%A0%87%E6%B3%95",
     ["第一编 总则", "第七编 侵权责任"], "现行施行版本（至2026-12-31止）：不以使用为目的恶意注册规制、商标许可备案对抗善意第三人及1-5倍惩罚性赔偿", (123, 123)),
    ("law_trademark_2026", "民商事关联单行法", "law", "中华人民共和国商标法（2026修订）", "2026修订 · 2027-01-01施行",
     "民法商法/商标法(2026-06-26).md", "https://flk.npc.gov.cn/detail?id=95bb747db54e419184eff06546515826&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E5%95%86%E6%A0%87%E6%B3%95",
     ["第一编 总则", "第七编 侵权责任"], "2026年6月26日修订，自2027年1月1日起施行（施行前请以2019修正本为准）", (123, 123)),
    ("law_anti_unfair_2025", "民商事关联单行法", "law", "中华人民共和国反不正当竞争法（2025修订）", "2025修订 · 2025-10-15施行",
     "经济法/反不正当竞争法(2025-06-27).md", "https://flk.npc.gov.cn/detail?id=ff808181971552b40197b1016efc5437&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E5%8F%8D%E4%B8%8D%E6%AD%A3%E5%BD%93%E7%AB%9E%E4%BA%89%E6%B3%95",
     ["第一编 总则", "第三编 合同", "第七编 侵权责任"], "商业混淆、商业贿赂、虚假宣传、侵犯商业秘密举证转移（第32条）及网络数据抓取不正当竞争规制", (123, 123)),
    ("law_pipl_2021", "民商事关联单行法", "law", "中华人民共和国个人信息保护法", "现行有效",
     "行政法/个人信息保护法(2021-08-20).md", "https://flk.npc.gov.cn/detail?id=ff8081817b6472a3017b656cc2040044&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E4%B8%AA%E4%BA%BA%E4%BF%A1%E6%81%AF%E4%BF%9D%E6%8A%A4%E6%B3%95",
     ["第一编 总则", "第四编 人格权", "第七编 侵权责任"], "与民法典第111条、第1034-1039条无缝衔接：告知同意规则、敏感个人信息、跨境传输及第69条个人信息侵权过错推定", (1034, 1039)),

    # ====== 四、民事诉讼与证据程序规范 (5部 —— 实体权利诉讼落地的程序铠甲) ======
    ("law_civil_proc_2023", "民事诉讼与证据程序法", "proc", "中华人民共和国民事诉讼法（2023修正）", "2024-01-01施行",
     "诉讼与非诉讼程序法/民事诉讼法(2023-09-01).md", "https://flk.npc.gov.cn/detail?id=ff8081818a21dc13018b425303b7086d&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E6%B0%91%E4%BA%8B%E8%AF%89%E8%AE%BC%E6%B3%95",
     ["第一编 总则", "第二编 物权", "第三编 合同", "第七编 侵权责任"], "管辖（合同履行地/侵权行为地/协议管辖）、诉前与诉中财产保全、第三人撤销之诉、执行异议之诉与涉外管辖新规", (188, 204)),
    ("interp_civil_proc_2022", "民事诉讼与证据程序法", "proc", "适用《民事诉讼法》的解释", "法释〔2022〕11号",
     "司法解释/最高人民法院关于适用《民事诉讼法》的解释(2022-04-01).md", "https://flk.npc.gov.cn/detail?id=ff80818181cdceb30181d801c31c4070&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E9%80%82%E7%94%A8%E3%80%8A%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E6%B0%91%E4%BA%8B%E8%AF%89%E8%AE%BC%E6%B3%95%E3%80%8B%E7%9A%84%E8%A7%A3%E9%87%8A",
     ["第一编 总则", "第三编 合同", "第七编 侵权责任"], "550条诉讼实务百科：接收货币一方所在地管辖（第18条）、要件事实举证责任分配总纲（第90-91条）、既判力与参与分配", (188, 204)),
    ("interp_evidence_2019", "民事诉讼与证据程序法", "proc", "民事诉讼证据的若干规定", "法释〔2019〕19号",
     "司法解释/最高人民法院关于民事诉讼证据的若干规定(2019-12-25).md", "https://flk.npc.gov.cn/detail?id=ff808081777d0c940177ccd29d894ded&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E6%B0%91%E4%BA%8B%E8%AF%89%E8%AE%BC%E8%AF%81%E6%8D%AE%E7%9A%84%E8%8B%A5%E5%B9%B2%E8%A7%84%E5%AE%9A",
     ["第一编 总则", "第三编 合同", "第七编 侵权责任"], "诉讼自认与撤回限制、书证提出命令（打击对方隐匿账册合同）、鉴定程序及微信/邮件/区块链电子数据真实性审查全规则", (135, 160)),
    ("interp_ip_evidence_2020", "民事诉讼与证据程序法", "proc", "知识产权民事诉讼证据规定", "法释〔2020〕12号",
     "司法解释/最高人民法院关于知识产权民事诉讼证据的若干规定(2020-11-16).md", "https://flk.npc.gov.cn/detail?id=ff808081777d07c50177cdb330855510&title=%E6%9C%80%E9%AB%98%E4%BA%BA%E6%B0%91%E6%B3%95%E9%99%A2%E5%85%B3%E4%BA%8E%E7%9F%A5%E8%AF%86%E4%BA%A7%E6%9D%83%E6%B0%91%E4%BA%8B%E8%AF%89%E8%AE%BC%E8%AF%81%E6%8D%AE%E7%9A%84%E8%8B%A5%E5%B9%B2%E8%A7%84%E5%AE%9A",
     ["第一编 总则", "第三编 合同", "第七编 侵权责任"], "取证陷阱合法性边界、时间戳/区块链存证审查、侵权获利账簿拒不提供的举证妨碍推定规则", (1185, 1185)),
    ("law_arbitration_2025", "民事诉讼与证据程序法", "proc", "中华人民共和国仲裁法（2025修订）", "2025修订 · 2026-03-01施行",
     "诉讼与非诉讼程序法/仲裁法(2025-09-12).md", "https://flk.npc.gov.cn/detail?id=58d7569a322b4eca9b22feaa4f5d7d4f&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E4%BB%B2%E8%A3%81%E6%B3%95",
     ["第三编 合同"], "非诉争议解决条款起草必读：仲裁协议独立性（衔接民法典第507条）、一裁终局、申请撤销与不予执行仲裁裁决法定事由", (507, 507)),
]

# 配套法规/司解效力与版本元数据（采用半开区间 [effectiveFrom, effectiveUntil)：effectiveFrom <= 查询日 < effectiveUntil 为施行中）
# 严禁在缺失 effectiveFrom 时猜测为现行有效；未填写者前端一律标示“效力待核实”
COMPANION_VERSION_META: dict[str, dict[str, object]] = {
    "shijian_2020": {"familyId": "interp_shijian", "versionId": "2020-12-29", "versionLabel": "2020发布", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "zongze_2022": {"familyId": "interp_zongze", "versionId": "2022-02-24", "versionLabel": "2022发布", "publishedOn": "2022-02-24", "effectiveFrom": "2022-03-01", "effectiveUntil": None},
    "wuquan_2020": {"familyId": "interp_wuquan_1", "versionId": "2020-12-29", "versionLabel": "2020发布", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "danbao_2020": {"familyId": "interp_danbao", "versionId": "2020-12-31", "versionLabel": "2020发布", "publishedOn": "2020-12-31", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "hetong_tongze_2023": {"familyId": "interp_hetong_tongze", "versionId": "2023-12-04", "versionLabel": "2023发布", "publishedOn": "2023-12-04", "effectiveFrom": "2023-12-05", "effectiveUntil": None},
    "hunyin_1_2020": {"familyId": "interp_hunyin_1", "versionId": "2020-12-29", "versionLabel": "2020发布", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "hunyin_2_2025": {"familyId": "interp_hunyin_2", "versionId": "2025-01-15", "versionLabel": "2025发布", "publishedOn": "2025-01-15", "effectiveFrom": "2025-02-01", "effectiveUntil": None},
    "jicheng_1_2020": {"familyId": "interp_jicheng_1", "versionId": "2020-12-29", "versionLabel": "2020发布", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "qinquan_1_2024": {"familyId": "interp_qinquan_1", "versionId": "2024-09-25", "versionLabel": "2024发布", "publishedOn": "2024-09-25", "effectiveFrom": "2024-09-27", "effectiveUntil": None},
    "maimai_2020": {"familyId": "interp_maimai", "versionId": "2020-12-29", "versionLabel": "2020修正", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "shangpinfang_2020": {"familyId": "interp_shangpinfang", "versionId": "2020-12-29", "versionLabel": "2020修正", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "minjian_jiedai_2020": {"familyId": "interp_minjian_jiedai", "versionId": "2020-12-29", "versionLabel": "2020第二次修正", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "fangwuzulin_2020": {"familyId": "interp_fangwuzulin", "versionId": "2020-12-29", "versionLabel": "2020修正", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "rongzizulin_2020": {"familyId": "interp_rongzizulin", "versionId": "2020-12-29", "versionLabel": "2020修正", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "jiangong_1_2020": {"familyId": "interp_jiangong_1", "versionId": "2020-12-29", "versionLabel": "2020发布", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "jishuhetong_2020": {"familyId": "interp_jishuhetong", "versionId": "2020-12-29", "versionLabel": "2020修正", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "wangluoxiaofei_2022": {"familyId": "interp_wangluoxiaofei_1", "versionId": "2022-03-01", "versionLabel": "2022发布", "publishedOn": "2022-03-01", "effectiveFrom": "2022-03-15", "effectiveUntil": None},
    "qufensuoyou_2020": {"familyId": "interp_qufensuoyou", "versionId": "2020-12-29", "versionLabel": "2020修正", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "renlianshibie_2021": {"familyId": "interp_renlianshibie", "versionId": "2021-07-27", "versionLabel": "2021发布", "publishedOn": "2021-07-27", "effectiveFrom": "2021-08-01", "effectiveUntil": None},
    "wangluorenshen_2020": {"familyId": "interp_wangluorenshen", "versionId": "2020-12-29", "versionLabel": "2020修正", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "jingshensunhai_2020": {"familyId": "interp_jingshensunhai", "versionId": "2020-12-29", "versionLabel": "2020修正", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "caili_2024": {"familyId": "interp_caili", "versionId": "2024-01-17", "versionLabel": "2024发布", "publishedOn": "2024-01-17", "effectiveFrom": "2024-02-01", "effectiveUntil": None},
    "rensun_2022": {"familyId": "interp_rensun", "versionId": "2022-04-24", "versionLabel": "2022修正", "publishedOn": "2022-04-24", "effectiveFrom": "2022-05-01", "effectiveUntil": None},
    "yiliaosunhai_2020": {"familyId": "interp_yiliaosunhai", "versionId": "2020-12-29", "versionLabel": "2020修正", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "daojiao_2020": {"familyId": "interp_daojiao", "versionId": "2020-12-29", "versionLabel": "2020修正", "publishedOn": "2020-12-29", "effectiveFrom": "2021-01-01", "effectiveUntil": None},
    "law_company_2023": {"familyId": "law_company", "versionId": "2023-12-29", "versionLabel": "2023修订", "publishedOn": "2023-12-29", "effectiveFrom": "2024-07-01", "effectiveUntil": None},
    "law_partnership_2006": {"familyId": "law_partnership", "versionId": "2006-08-27", "versionLabel": "2006修订", "publishedOn": "2006-08-27", "effectiveFrom": "2007-06-01", "effectiveUntil": None},
    "law_bankruptcy_2006": {"familyId": "law_bankruptcy", "versionId": "2006-08-27", "versionLabel": "2006通过", "publishedOn": "2006-08-27", "effectiveFrom": "2007-06-01", "effectiveUntil": None},
    "law_consumer_2013": {"familyId": "law_consumer", "versionId": "2013-10-25", "versionLabel": "2013第二次修正", "publishedOn": "2013-10-25", "effectiveFrom": "2014-03-15", "effectiveUntil": None},
    "reg_consumer_2024": {"familyId": "reg_consumer", "versionId": "2024-03-15", "versionLabel": "2024颁布", "publishedOn": "2024-03-15", "effectiveFrom": "2024-07-01", "effectiveUntil": None},
    "law_ecommerce_2018": {"familyId": "law_ecommerce", "versionId": "2018-08-31", "versionLabel": "2018通过", "publishedOn": "2018-08-31", "effectiveFrom": "2019-01-01", "effectiveUntil": None},
    "law_copyright_2020": {"familyId": "law_copyright", "versionId": "2020-11-11", "versionLabel": "2020第三次修正", "publishedOn": "2020-11-11", "effectiveFrom": "2021-06-01", "effectiveUntil": None},
    "law_trademark_2019": {
        "familyId": "law_trademark",
        "versionId": "2019-04-23",
        "versionLabel": "2019修正",
        "publishedOn": "2019-04-23",
        "effectiveFrom": "2019-11-01",
        "effectiveUntil": "2027-01-01",
        "revisionNote": "2019年4月23日第四次修正，2019年11月1日起施行；2027年1月1日由2026年修订版接替施行。",
    },
    "law_trademark_2026": {
        "familyId": "law_trademark",
        "versionId": "2026-06-26",
        "versionLabel": "2026修订",
        "publishedOn": "2026-06-26",
        "effectiveFrom": "2027-01-01",
        "effectiveUntil": None,
        "revisionNote": "2026年6月26日修订，第87条规定自2027年1月1日起施行；施行前适用2019年修正本。",
    },
    "law_anti_unfair_2025": {"familyId": "law_anti_unfair", "versionId": "2025-06-27", "versionLabel": "2025修订", "publishedOn": "2025-06-27", "effectiveFrom": "2025-10-15", "effectiveUntil": None},
    "law_pipl_2021": {"familyId": "law_pipl", "versionId": "2021-08-20", "versionLabel": "2021通过", "publishedOn": "2021-08-20", "effectiveFrom": "2021-11-01", "effectiveUntil": None},
    "law_civil_proc_2023": {"familyId": "law_civil_proc", "versionId": "2023-09-01", "versionLabel": "2023修正", "publishedOn": "2023-09-01", "effectiveFrom": "2024-01-01", "effectiveUntil": None},
    "interp_civil_proc_2022": {"familyId": "interp_civil_proc", "versionId": "2022-04-01", "versionLabel": "2022修正", "publishedOn": "2022-04-01", "effectiveFrom": "2022-04-10", "effectiveUntil": None},
    "interp_evidence_2019": {"familyId": "interp_evidence", "versionId": "2019-12-25", "versionLabel": "2019修正", "publishedOn": "2019-12-25", "effectiveFrom": "2020-05-01", "effectiveUntil": None},
    "interp_ip_evidence_2020": {"familyId": "interp_ip_evidence", "versionId": "2020-11-16", "versionLabel": "2020发布", "publishedOn": "2020-11-16", "effectiveFrom": "2020-11-18", "effectiveUntil": None},
    "law_arbitration_2025": {"familyId": "law_arbitration", "versionId": "2025-09-12", "versionLabel": "2025修订", "publishedOn": "2025-09-12", "effectiveFrom": "2026-03-01", "effectiveUntil": None},
}

ARTICLE_HEADER_RE = re.compile(r"^(第[一二三四五六七八九十百千零〇两\d]+条(?:之[一二三四五六七八九十]+)?)\s*(.*)$")
HEADING_RE = re.compile(r"^(#{2,5})\s+(.*)$")
TIME_EXPR_RE = re.compile(
    r"(二十年|十年|五年|四年|三年|二年|两年|一年|十八个月|六个月|三个月|九十日|六十日|三十日|十五日|十日|七日|五日|合理期限)"
)

# 跨法域制度关键词精准锚定
INSTITUTION_ANCHORS: list[tuple[str, list[int]]] = [
    ("预约合同", [495]),
    ("格式条款", [496, 497, 498]),
    ("显失公平", [151]),
    ("重大误解", [147]),
    ("欺诈", [148, 149]),
    ("胁迫", [150]),
    ("通谋虚伪", [146]),
    ("虚假意思表示", [146]),
    ("强制性规定", [153]),
    ("公序良俗", [8, 153]),
    ("报批义务", [502]),
    ("无权代理", [171]),
    ("表见代理", [172]),
    ("职务代理", [170]),
    ("越权代表", [61, 504]),
    ("法定代表人", [61, 504]),
    ("法人人格", [83]),
    ("滥用法人独立地位", [83]),
    ("出资人", [83]),
    ("决议不成立", [85, 134]),
    ("撤销决议", [85]),
    ("诉讼时效", [188, 192, 195]),
    ("除斥期间", [199]),
    ("正当防卫", [181]),
    ("紧急避险", [182]),
    ("见义勇为", [183, 184]),
    ("预告登记", [221]),
    ("异议登记", [220]),
    ("善意取得", [311]),
    ("按份共有", [297, 305]),
    ("共同共有", [299, 308]),
    ("建筑物区分所有", [271, 278]),
    ("业主大会", [277, 278]),
    ("车位", [275, 276]),
    ("住改商", [279]),
    ("公司对外担保", [61, 388, 504]),
    ("为他人提供担保", [61, 388, 504]),
    ("关联担保", [61, 388, 504]),
    ("独立保函", [388]),
    ("一般保证", [686, 687, 693]),
    ("连带责任保证", [688, 693]),
    ("保证期间", [692, 693]),
    ("混合担保", [392]),
    ("最高额抵押", [420]),
    ("动产抵押", [403, 404, 416]),
    ("浮动抵押", [396, 416]),
    ("价款债权抵押", [416]),
    ("流押", [401]),
    ("流质", [428]),
    ("让与担保", [388, 401, 428]),
    ("所有权保留", [641, 642]),
    ("融资租赁", [735, 745, 752]),
    ("保理合同", [761, 763, 766]),
    ("应收账款质押", [440, 445]),
    ("留置权", [447, 456]),
    ("同时履行抗辩", [525]),
    ("不安抗辩", [527]),
    ("以物抵债", [509, 401]),
    ("情势变更", [533]),
    ("代位权", [535, 536, 537]),
    ("债权人撤销权", [538, 539, 540, 541]),
    ("债权转让", [545, 546, 547, 548, 549]),
    ("债务转移", [551]),
    ("债务加入", [552]),
    ("合同解除", [562, 563, 565, 566]),
    ("抵销", [568, 569]),
    ("提存", [570]),
    ("可得利益", [584]),
    ("违约金", [585]),
    ("定金", [586, 587, 588]),
    ("减损义务", [591]),
    ("一物数卖", [215, 598]),
    ("检验期限", [621, 622]),
    ("质量异议", [621]),
    ("分期付款", [634]),
    ("民间借贷", [667, 675, 679, 680]),
    ("砍头息", [670]),
    ("转租", [716, 718]),
    ("承租人优先购买权", [726, 728]),
    ("买卖不破租赁", [725]),
    ("装饰装修", [715]),
    ("建设工程价款优先受偿权", [807]),
    ("实际施工人", [791, 793, 807]),
    ("竣工验收", [799]),
    ("职务技术成果", [847]),
    ("委托开发", [859]),
    ("合作开发", [860]),
    ("技术秘密", [868, 871]),
    ("七日无理由退货", [562]),
    ("直播间运营者", [491, 1195]),
    ("电子数据", [137, 469, 491]),
    ("数据电文", [137, 469, 491]),
    ("人脸信息", [1034, 1035]),
    ("敏感个人信息", [1034, 1035]),
    ("肖像权", [1018, 1019]),
    ("名誉权", [1024, 1025]),
    ("隐私权", [1032, 1033]),
    ("彩礼", [1042]),
    ("夫妻共同财产", [1062]),
    ("夫妻共同债务", [1064]),
    ("离婚经济补偿", [1088]),
    ("离婚损害赔偿", [1091]),
    ("打印遗嘱", [1136]),
    ("代书遗嘱", [1135]),
    ("遗产管理人", [1145, 1147]),
    ("惩罚性赔偿", [179, 1185, 1207, 1232]),
    ("用人单位的工作人员", [1191]),
    ("劳务派遣", [1191]),
    ("安全保障义务", [1198]),
    ("自甘风险", [1176]),
    ("好意同乘", [1217]),
    ("高空抛物", [1254]),
    ("医疗损害", [1218, 1222]),
    ("机动车交通事故", [1208, 1213]),
    ("残疾赔偿金", [1179]),
    ("死亡赔偿金", [1179]),
    ("精神损害赔偿", [1183]),
    ("举证证明责任", [143, 188, 577, 1165]),
    ("书证提出命令", [469, 577, 1185]),
    ("仲裁协议", [507]),
]

# 《民法典》各编章与 40 部配套司解/关联单行法的体系化映射规则（确保1-1260条每一条都有完整配套法源矩阵）
CHAPTER_COMPANION_RULES: list[tuple[int, int, list[str]]] = [
    (1, 12, ["shijian_2020", "zongze_2022", "interp_civil_proc_2022"]),
    (13, 56, ["zongze_2022", "hunyin_1_2020", "interp_civil_proc_2022"]),
    (57, 101, ["law_company_2023", "zongze_2022", "law_bankruptcy_2006", "danbao_2020"]),
    (102, 108, ["law_partnership_2006", "zongze_2022", "interp_civil_proc_2022"]),
    (109, 122, ["zongze_2022", "law_pipl_2021", "renlianshibie_2021"]),
    (123, 123, ["law_copyright_2020", "law_trademark_2019", "law_trademark_2026", "law_anti_unfair_2025", "interp_ip_evidence_2020"]),
    (124, 132, ["zongze_2022", "jicheng_1_2020", "law_company_2023"]),
    (133, 160, ["zongze_2022", "hetong_tongze_2023", "interp_evidence_2019"]),
    (161, 175, ["zongze_2022", "hetong_tongze_2023", "law_company_2023"]),
    (176, 187, ["zongze_2022", "qinquan_1_2024", "hetong_tongze_2023"]),
    (188, 204, ["zongze_2022", "law_civil_proc_2023", "interp_civil_proc_2022"]),
    (205, 240, ["wuquan_2020", "shangpinfang_2020", "law_civil_proc_2023"]),
    (241, 270, ["wuquan_2020"]),
    (271, 296, ["qufensuoyou_2020", "wuquan_2020"]),
    (297, 322, ["wuquan_2020", "law_bankruptcy_2006"]),
    (323, 385, ["wuquan_2020", "shangpinfang_2020"]),
    (386, 462, ["danbao_2020", "wuquan_2020", "law_bankruptcy_2006", "law_company_2023"]),
    (463, 508, ["hetong_tongze_2023", "law_consumer_2013", "reg_consumer_2024", "law_ecommerce_2018", "law_arbitration_2025", "interp_evidence_2019"]),
    (509, 594, ["hetong_tongze_2023", "danbao_2020", "law_bankruptcy_2006", "interp_civil_proc_2022"]),
    (595, 647, ["maimai_2020", "shangpinfang_2020", "danbao_2020", "law_consumer_2013", "wangluoxiaofei_2022"]),
    (648, 666, ["hetong_tongze_2023", "caili_2024"]),
    (667, 680, ["minjian_jiedai_2020", "danbao_2020", "hetong_tongze_2023"]),
    (681, 702, ["danbao_2020", "hetong_tongze_2023", "law_company_2023"]),
    (703, 734, ["fangwuzulin_2020", "hetong_tongze_2023"]),
    (735, 760, ["rongzizulin_2020", "danbao_2020"]),
    (761, 769, ["danbao_2020", "hetong_tongze_2023"]),
    (770, 787, ["hetong_tongze_2023", "qinquan_1_2024"]),
    (788, 808, ["jiangong_1_2020", "hetong_tongze_2023"]),
    (809, 842, ["hetong_tongze_2023", "law_ecommerce_2018"]),
    (843, 887, ["jishuhetong_2020", "law_copyright_2020", "law_anti_unfair_2025", "interp_ip_evidence_2020"]),
    (888, 966, ["hetong_tongze_2023", "qufensuoyou_2020"]),
    (967, 978, ["law_partnership_2006", "hetong_tongze_2023"]),
    (979, 988, ["hetong_tongze_2023", "zongze_2022"]),
    (989, 1031, ["wangluorenshen_2020", "jingshensunhai_2020", "qinquan_1_2024"]),
    (1032, 1039, ["law_pipl_2021", "renlianshibie_2021", "wangluorenshen_2020"]),
    (1040, 1121, ["hunyin_1_2020", "hunyin_2_2025", "caili_2024"]),
    (1122, 1163, ["jicheng_1_2020", "hunyin_1_2020"]),
    (1164, 1207, ["qinquan_1_2024", "rensun_2022", "jingshensunhai_2020", "wangluorenshen_2020", "law_consumer_2013"]),
    (1208, 1217, ["daojiao_2020", "qinquan_1_2024", "rensun_2022"]),
    (1218, 1228, ["yiliaosunhai_2020", "rensun_2022"]),
    (1229, 1258, ["qinquan_1_2024", "rensun_2022"]),
    (1259, 1260, ["shijian_2020"]),
]

# 精选跨法域核心条文精准对点挂载（民法典条号 -> [(doc_id, item_no), ...]）
DIRECT_SISTER_MOUNTS: dict[int, list[tuple[str, int]]] = {
    61: [("law_company_2023", 11), ("law_company_2023", 15)],
    62: [("law_company_2023", 11)],
    70: [("law_company_2023", 232), ("law_bankruptcy_2006", 7)],
    83: [("law_company_2023", 21), ("law_company_2023", 23)],
    85: [("law_company_2023", 25), ("law_company_2023", 26), ("law_company_2023", 27)],
    102: [("law_partnership_2006", 2)],
    111: [("law_pipl_2021", 4), ("law_pipl_2021", 13), ("law_pipl_2021", 69)],
    123: [("law_copyright_2020", 10), ("law_copyright_2020", 54), ("law_anti_unfair_2025", 7)],
    137: [("law_ecommerce_2018", 49), ("interp_evidence_2019", 14)],
    143: [("interp_civil_proc_2022", 90), ("interp_civil_proc_2022", 91)],
    188: [("law_civil_proc_2023", 122), ("interp_civil_proc_2022", 219)],
    388: [("law_company_2023", 15), ("law_bankruptcy_2006", 109)],
    469: [("interp_evidence_2019", 14), ("interp_evidence_2019", 93), ("interp_evidence_2019", 94)],
    491: [("law_ecommerce_2018", 49), ("wangluoxiaofei_2022", 1)],
    496: [("law_consumer_2013", 26), ("reg_consumer_2024", 17)],
    497: [("law_consumer_2013", 26), ("reg_consumer_2024", 17)],
    504: [("law_company_2023", 15), ("law_company_2023", 11)],
    507: [("law_arbitration_2025", 19), ("law_civil_proc_2023", 35)],
    511: [("interp_civil_proc_2022", 18)],
    538: [("law_bankruptcy_2006", 31), ("law_bankruptcy_2006", 32)],
    568: [("law_bankruptcy_2006", 40)],
    577: [("interp_civil_proc_2022", 91), ("interp_evidence_2019", 47)],
    617: [("law_consumer_2013", 24), ("law_consumer_2013", 55)],
    641: [("law_bankruptcy_2006", 38)],
    686: [("law_company_2023", 15)],
    1034: [("law_pipl_2021", 4), ("law_pipl_2021", 28), ("law_pipl_2021", 69)],
    1035: [("law_pipl_2021", 13), ("law_pipl_2021", 14)],
    1165: [("interp_civil_proc_2022", 90), ("interp_civil_proc_2022", 91)],
    1185: [("law_copyright_2020", 54), ("interp_ip_evidence_2020", 24)],
    1195: [("law_ecommerce_2018", 42), ("law_ecommerce_2018", 43)],
    1197: [("law_ecommerce_2018", 45)],
}

EXTRA_AUTHORITATIVE_CASES = [
    {
        "id": "spc-guiding-166",
        "source": "最高法指导性案例第166号（第30批）",
        "title": "北京隆昌伟业贸易有限公司诉北京城建重工有限公司合同纠纷案",
        "facts": "双方就债务清偿达成执行和解/清偿协议，约定申请解除财产保全措施及违约金责任。债权人依约申请法院解除了保全措施后，债务人违反诚信原则拒不履行和解协议，并在后续违约金诉讼中请求减少违约金。",
        "holdingGist": "一方依约申请解除财产保全措施后，另一方违反诚实信用原则不履行和解协议，并在和解协议违约金诉讼中请求减少违约金的，人民法院对违约方要求减少违约金的请求不予支持。",
        "analysis": "防范“假和解、骗解封、真逃债”！与《合同编通则解释》第65条第2款“恶意违约的当事人一方请求减少违约金的，人民法院一般不予支持”一脉相承。",
        "linkedArticles": [7, 585, 584],
        "isTeachingExample": False,
        "verifyUrl": "https://www.court.gov.cn/zixun/xiangqing/331231.html",
        "verifyLabel": "最高法官网第30批指导案例公报原文",
        "verifyQuery": "指导案例166号 北京隆昌伟业贸易有限公司"
    },
    {
        "id": "spc-guiding-167",
        "source": "最高法指导性案例第167号（第30批）",
        "title": "北京大唐燃料有限公司诉山东百富物流有限公司买卖合同纠纷案",
        "facts": "债权人提起代位权诉讼胜诉后，在执行程序中因次债务人（相对人）无可供执行财产而被裁定终结本次执行程序。债权人遂就未实际获得清偿的债权另行向主债务人起诉主张权利，主债务人以重复起诉抗辩。",
        "holdingGist": "代位权诉讼执行中因相对人无可供执行财产而终结本次执行程序，债权人就未实际获得清偿的债权另行向债务人主张权利的，人民法院应予支持。",
        "analysis": "明确《民法典》第537条代位权诉讼中主债权债务消灭的前提是次债务人“实际履行了清偿义务”，未实际回款前不影响回头追索主债务人！",
        "linkedArticles": [535, 537],
        "isTeachingExample": False,
        "verifyUrl": "https://www.court.gov.cn/zixun/xiangqing/331231.html",
        "verifyLabel": "最高法官网第30批指导案例公报原文",
        "verifyQuery": "指导案例167号 北京大唐燃料有限公司"
    },
    {
        "id": "spc-guiding-168",
        "source": "最高法指导性案例第168号（第30批）",
        "title": "中信银行股份有限公司东莞分行诉陈志华等金融借款合同纠纷案",
        "facts": "抵押人签订不动产抵押合同后未依约配合办理抵押登记，主债务人违约后，债权人依据有效抵押合同诉请抵押人在抵押物价值范围内承担违约赔偿责任。",
        "holdingGist": "以不动产提供抵押担保，抵押人未依抵押合同约定办理抵押登记的，不影响抵押合同的效力；债权人依据抵押合同主张抵押人在抵押物价值范围内承担违约赔偿责任的，人民法院应予支持（抵押权人对未办登记有过错的相应减责）。",
        "analysis": "《民法典》第215条物债区分原则与《担保制度解释》第46条核心实务典范。",
        "linkedArticles": [215, 388, 402],
        "isTeachingExample": False,
        "verifyUrl": "https://www.court.gov.cn/zixun/xiangqing/331231.html",
        "verifyLabel": "最高法官网第30批指导案例公报原文",
        "verifyQuery": "指导案例168号 中信银行股份有限公司东莞分行诉陈志华"
    },
    {
        "id": "spc-caselib-danbao-01",
        "source": "教学示例（非实录个案 · 规则参考）",
        "title": "公司法定代表人未经股东会决议对外关联担保善意审查（教学示例）",
        "facts": "实业公司法定代表人未经股东会决议，为实控人关联企业贷款提供连带责任保证，债权人未核对公司章程关于关联担保须经股东会决议的规定。",
        "holdingGist": "接受公司为关联方提供担保时，负有审查公司章程及适格股东会决议的形式审查义务。未尽合理审查义务的不构成善意相对人，保证合同对公司不发生效力；双方均有过错的，公司承担债务人不能清偿部分不超过二分之一的赔偿责任。",
        "analysis": "精准诠释《民法典》第61条、第504条、新《公司法》第15条与《担保制度解释》第7条、第17条的联动适用。",
        "linkedArticles": [61, 388, 504],
        "isTeachingExample": True,
        "verifyUrl": "https://rmfyalk.court.gov.cn/",
        "verifyLabel": "前往人民法院案例库检索真实参考案例",
        "verifyQuery": "公司为股东或者实际控制人提供关联担保 善意审查"
    },
    {
        "id": "spc-guiding-67",
        "source": "最高法指导性案例第67号（第14批）",
        "title": "汤长龙诉周士海股权转让纠纷案",
        "facts": "有限责任公司股权分期付款转让合同中，受让人延迟支付部分股权转让款达到总价五分之一，转让人援引分期付款买卖解除规则要求解除股权转让合同。",
        "holdingGist": "有限责任公司股权分期支付转让款中发生受让人延迟或者拒付等违约情形，转让人要求解除双方签订的股权转让合同的，不适用分期付款买卖中未付到期价款达五分之一即可解除合同的规定。",
        "analysis": "区分普通消费动产分期买卖与商事股权交易稳定性保护，防止转让人借股权升值利用分期逾期条款收回股权。",
        "linkedArticles": [634, 563, 646],
        "isTeachingExample": False,
        "verifyUrl": "https://www.court.gov.cn/shenpan/gengduo/77.html",
        "verifyLabel": "最高法官网指导性案例专栏核查",
        "verifyQuery": "指导案例67号 汤长龙诉周士海股权转让纠纷案"
    },
    {
        "id": "spc-gazette-baoli",
        "source": "教学示例（非实录个案 · 规则参考）",
        "title": "商业保理中虚构基础应收账款不得对抗善意保理人（教学示例）",
        "facts": "买卖双方合谋签订无真实货物交付的背景合同并向保理人出具《应收账款确认函》，套取融资款后债务人以基础交易系通谋虚伪无效抗辩拒付。",
        "holdingGist": "债权人与债务人虚构应收账款作为转让标的与保理人订立保理合同的，只要保理人受让时不知虚构事实，虚构应收账款的债务人不得以应收账款不存在对抗善意保理人。",
        "analysis": "《民法典》第763条是第146条通谋虚伪无效不得对抗善意第三人的具体化商事外观保护规则。",
        "linkedArticles": [146, 761, 763],
        "isTeachingExample": True,
        "verifyUrl": "https://rmfyalk.court.gov.cn/",
        "verifyLabel": "前往人民法院案例库检索真实参考案例",
        "verifyQuery": "保理合同 虚构应收账款 民法典第七百六十三条"
    },
    {
        "id": "spc-caselib-yuyue",
        "source": "教学示例（非实录个案 · 规则参考）",
        "title": "商品房认购预约合同磋商违背诚信违约赔偿（教学示例）",
        "facts": "买受人签署《认购书》并交纳定金，约定15日内签正式网签合同。后出卖人在磋商本约时强加明显背离预约内容的苛刻条件致本约未能签订。",
        "holdingGist": "预约合同生效后，一方在磋商订立本约合同时提出明显背离预约合同约定的条件导致未能订立本约的，构成违反预约合同义务，应适用定金罚则或赔偿对方合理信赖及交易机会损失。",
        "analysis": "紧扣《民法典》第495条与《合同编通则解释》第6-8条诚信磋商标准。",
        "linkedArticles": [495, 587],
        "isTeachingExample": True,
        "verifyUrl": "https://gongbao.court.gov.cn/Details/f4722cf61c92a585f04b2ecd334f5b.html",
        "verifyLabel": "核对最高法《合同编通则解释》公报原文",
        "verifyQuery": "预约合同 违背诚信原则 赔偿损失"
    },
    {
        "id": "spc-caselib-daiweiquan",
        "source": "教学示例（非实录个案 · 规则参考）",
        "title": "债权人代位权诉讼管辖与次债权仲裁协议衔接（教学示例）",
        "facts": "债务人怠于通过诉讼或仲裁主张到期工程结算款，债权人向次债务人住所地法院提起代位权诉讼，次债务人以其与债务人订有仲裁协议提出异议。",
        "holdingGist": "代位权诉讼由次债务人住所地法院管辖；债务人与次债务人之间的仲裁协议不当然剥夺代位债权人诉权，次债务人在首次开庭前申请仲裁的，法院可中止代位权诉讼。",
        "analysis": "《民法典》第535条、第537条与《合同编通则解释》第35-36条实务标准。",
        "linkedArticles": [535, 537],
        "isTeachingExample": True,
        "verifyUrl": "https://gongbao.court.gov.cn/Details/f4722cf61c92a585f04b2ecd334f5b.html",
        "verifyLabel": "核对最高法《合同编通则解释》第35-36条原文",
        "verifyQuery": "债权人代位权诉讼 仲裁协议 管辖"
    },
    {
        "id": "spc-caselib-yiwudizhai",
        "source": "教学示例（非实录个案 · 规则参考）",
        "title": "债务履行期届满后达成以物抵债协议未履行之新旧债选择权（教学示例）",
        "facts": "借款到期后双方签订《以房抵债协议》抵顶欠款，但债务人迟迟不配合办理过户，债权人诉请恢复按原借款合同偿还本息。",
        "holdingGist": "债务履行期限届满后达成的以物抵债协议，除非当事人明确约定消灭旧债，否则债务人不履行以物抵债协议的，债权人既可请求履行以物抵债协议，也可恢复请求履行原金钱债务。",
        "analysis": "结合《合同编通则解释》第27-28条：期前以物抵债适用流押清算规则（第401条），期后以物抵债赋予债权人双重选择权。",
        "linkedArticles": [401, 509, 577],
        "isTeachingExample": True,
        "verifyUrl": "https://gongbao.court.gov.cn/Details/f4722cf61c92a585f04b2ecd334f5b.html",
        "verifyLabel": "核对最高法《合同编通则解释》第27-28条原文",
        "verifyQuery": "履行期限届满后 以物抵债 原债务"
    },
    {
        "id": "spc-caselib-fuqigongzhai",
        "source": "教学示例（非实录个案 · 规则参考）",
        "title": "夫妻一方单方大额举债转入独资控股企业之共同债务排除（教学示例）",
        "facts": "丈夫婚内单方立据大额借款用于其独资控制企业周转，妻子未签字追认亦未参与公司经营管理，债权人诉请夫妻连带偿还。",
        "holdingGist": "夫妻一方以个人名义超出家庭日常生活需要所负债务，款项进入一方单方经营控制的企业且债权人未能举证证明配偶参与共同经营或债务利益实际用于家庭共同生活的，不认定为夫妻共同债务。",
        "analysis": "明确《民法典》第1064条第2款由债权人承担举证责任的刚性边界。",
        "linkedArticles": [1064, 679],
        "isTeachingExample": True,
        "verifyUrl": "https://rmfyalk.court.gov.cn/",
        "verifyLabel": "前往人民法院案例库检索真实参考案例",
        "verifyQuery": "夫妻共同债务 共同生产经营 举证责任"
    }
]


def derive_auto_title(article_no: int, first_para: str, section_title: str, chapter_title: str) -> str:
    if article_no in CURATED_TITLES:
        return CURATED_TITLES[article_no]
    clean = re.sub(r"[，。；：、“”（）\s]+", " ", first_para).strip()
    first_clause = first_para.split("。")[0].split("；")[0]
    m_def = re.match(r"^(.{2,14}?)是(?:指)?", first_clause)
    if m_def and "当事人" not in m_def.group(1) and "人民法院" not in m_def.group(1):
        return f"{m_def.group(1)}定义"
    head = first_clause.split("，")[0].strip()
    if 3 <= len(head) <= 16:
        return head
    if len(head) > 16:
        return head[:15] + "…"
    base = section_title or chapter_title
    base = re.sub(r"^第[一二三四五六七八九十百]+(章|节)\s*", "", base)
    return f"{base}规则" if base else clean[:12]


def classify_article(article_no: int, full_text: str) -> dict:
    has_proviso = bool(re.search(r"(但是|但[^，。]{0,16}除外|另有规定的除外|另有约定的除外)", full_text))
    is_default_rule = bool(
        re.search(r"(当事人另有约定的除外|有约定的，按照约定|按照约定|依照其约定|没有约定或者约定不明确)", full_text)
    )
    has_good_faith = bool(re.search(r"(善意相对人|善意第三人|善意受让人|受让人.*是善意|不得对抗善意)", full_text))
    time_limits = list(dict.fromkeys(TIME_EXPR_RE.findall(full_text)))

    if re.search(r"(无效|不发生效力|不产生效力|可请求人民法院或者仲裁机构予以撤销)", full_text):
        norm_cat = "效力评价规范"
    elif re.search(r"(有权拒绝|不承担民事责任|不承担责任|不承担侵权责任|诉讼时效期间届满|不得对抗)", full_text):
        norm_cat = "抗辩/免责规范"
    elif re.search(r"(有权请求|应当承担.*责任|请求.*赔偿|请求.*返还|应当支付|承担违约责任|承担侵权责任|承担连带责任)", full_text):
        norm_cat = "请求权基础"
    elif re.search(r"(享有.*权|归.*所有|设立|自.*时成立|自.*时发生效力)", full_text):
        norm_cat = "权属与变动规范"
    else:
        norm_cat = "辅助/解释规范"

    if article_no in DEEP_PRACTICE_GUIDES or article_no in CURATED_TITLES:
        tier = "S" if (article_no in DEEP_PRACTICE_GUIDES or norm_cat in ("请求权基础", "效力评价规范", "抗辩/免责规范")) else "A"
    elif has_proviso or is_default_rule or time_limits or norm_cat == "请求权基础":
        tier = "A"
    else:
        tier = "B"

    auto_lit_tips: list[str] = []
    auto_nonlit_tips: list[str] = []

    if norm_cat == "请求权基础":
        auto_lit_tips.append("本条具备请求权基础属性，起诉状『诉讼请求与法律依据』可直接援引，注意逐句拆解前段构成要件准备证据清单。")
    elif norm_cat == "抗辩/免责规范":
        auto_lit_tips.append("本条系核心抗辩/减免责依据，代理被告答辩时应针对免责前提事实承担证明责任并在一审辩论终结前明确提出。")
    elif norm_cat == "效力评价规范":
        auto_lit_tips.append("涉及法律行为效力否定或可撤销评价，注意区分绝对无效（法院主动审查）与可撤销（须当事人在除斥期间内以诉或反诉行使）。")

    if has_proviso:
        auto_lit_tips.append("条文包含『但是 / 除外』但书转折结构：主张原则规定一方证明主文要件，主张例外豁免一方须对但书事实承担举证责任。")
    if time_limits:
        auto_lit_tips.append(f"条文内嵌法定期间要素（{'、'.join(time_limits)}），办案立案与答辩时务必先拉时间轴核验是否属于不中断的除斥期间或通知失权期。")
    if has_good_faith:
        auto_lit_tips.append("涉及『善意相对人/第三人』保护规则：注意核查交易时公示登记状态、对价合理性及形式审查留痕证据。")

    if is_default_rule:
        auto_nonlit_tips.append("【意思自治黄金窗口】本条属于任意性兜底/补充规范（含约定优先表述），起草与修改合同时可通过专门特约条款覆盖法定默认规则，为己方客户争取更优商业安排。")
    else:
        auto_nonlit_tips.append("审查合同时注意核对交易安排是否与本条法定规则冲突；若本条属强制性边界，切勿试图以私下特约硬性排除，应改用风险分担或触发条件细化条款。")

    if time_limits:
        auto_nonlit_tips.append(f"合同履约合规台账提示：建议围绕法定期间（{'、'.join(time_limits)}）在企业合同管理系统中设置提前预警节点与书面发函模板。")

    return {
        "normCategory": norm_cat,
        "importanceTier": tier,
        "hasProviso": has_proviso,
        "isDefaultRule": is_default_rule,
        "hasGoodFaith": has_good_faith,
        "timeLimits": time_limits,
        "autoLitigationTips": auto_lit_tips,
        "autoNonLitigationTips": auto_nonlit_tips,
    }


def extract_code_refs(text: str, self_no: int | None = None, prefix_required: bool = False) -> list[int]:
    refs: set[int] = set()
    if prefix_required:
        pattern = re.compile(
            r"民法典((?:第[一二三四五六七八九十百千零〇两\d]+条(?:第[一二三四五六七八九十]+款)?(?:第[一二三四五六七八九十]+项)?[、，至和及]?)+)"
        )
        for m in pattern.finditer(text):
            chunk = m.group(1)
            for rm in re.finditer(r"第([一二三四五六七八九十百千零〇两\d]+)条至第([一二三四五六七八九十百千零〇两\d]+)条", chunk):
                a, b = cn_to_int(rm.group(1)), cn_to_int(rm.group(2))
                if 1 <= a <= b <= 1260 and (b - a) <= 25:
                    refs.update(range(a, b + 1))
            for sm in re.finditer(r"第([一二三四五六七八九十百千零〇两\d]+)条", chunk):
                n = cn_to_int(sm.group(1))
                if 1 <= n <= 1260:
                    refs.add(n)
    else:
        for rm in re.finditer(r"第([一二三四五六七八九十百千零〇两\d]+)条至第([一二三四五六七八九十百千零〇两\d]+)条", text):
            a, b = cn_to_int(rm.group(1)), cn_to_int(rm.group(2))
            if 1 <= a <= b <= 1260 and (b - a) <= 25:
                refs.update(range(a, b + 1))
        for sm in re.finditer(r"第([一二三四五六七八九十百千零〇两\d]+)条", text):
            n = cn_to_int(sm.group(1))
            if 1 <= n <= 1260:
                refs.add(n)
        if self_no and "前条" in text and self_no > 1:
            refs.add(self_no - 1)

    if self_no in refs:
        refs.discard(self_no)
    return sorted(refs)


def parse_civil_code() -> tuple[list[dict], list[dict]]:
    books_tree: list[dict] = []
    articles: list[dict] = []

    for book_id, book_title, filename in BOOK_SPECS:
        raw = (RAW_DIR / "民法典" / filename).read_text(encoding="utf-8")
        if "<!-- INFO END -->" in raw:
            raw = raw.split("<!-- INFO END -->", 1)[1]

        part_title = ""
        chapter_title = ""
        section_title = ""
        chapters_map: dict[str, dict] = {}
        current_article: dict | None = None

        def flush_article() -> None:
            nonlocal current_article
            if not current_article:
                return
            full_text = "\n".join(p["text"] for p in current_article["paragraphs"])
            current_article["fullText"] = full_text
            current_article["summaryTitle"] = derive_auto_title(
                current_article["articleNo"],
                current_article["paragraphs"][0]["text"] if current_article["paragraphs"] else "",
                current_article["sectionTitle"],
                current_article["chapterTitle"],
            )
            signals = classify_article(current_article["articleNo"], full_text)
            current_article.update(signals)
            current_article["cites"] = extract_code_refs(
                full_text, self_no=current_article["articleNo"], prefix_required=False
            )
            current_article["citedBy"] = []
            current_article["deepGuide"] = DEEP_PRACTICE_GUIDES.get(current_article["articleNo"])
            current_article["judicialInterpRefs"] = []
            current_article["sisterLawRefs"] = []
            current_article["chapterCompanionDocIds"] = []
            current_article["cases"] = []
            articles.append(current_article)

            chap_key = f"{current_article['partTitle']}|{current_article['chapterTitle']}"
            if chap_key not in chapters_map:
                chapters_map[chap_key] = {
                    "id": f"{book_id}-chap-{len(chapters_map) + 1}",
                    "partTitle": current_article["partTitle"],
                    "chapterTitle": current_article["chapterTitle"] or book_title,
                    "startArticle": current_article["articleNo"],
                    "endArticle": current_article["articleNo"],
                    "articleCount": 0,
                }
            chapters_map[chap_key]["endArticle"] = current_article["articleNo"]
            chapters_map[chap_key]["articleCount"] += 1
            current_article = None

        for raw_line in raw.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            hm = HEADING_RE.match(line)
            if hm:
                flush_article()
                htext = hm.group(2).strip()
                if "分编" in htext:
                    part_title = htext
                    chapter_title = ""
                    section_title = ""
                elif "章" in htext:
                    chapter_title = htext
                    section_title = ""
                elif "节" in htext:
                    section_title = htext
                continue

            am = ARTICLE_HEADER_RE.match(line)
            if am:
                flush_article()
                art_label = am.group(1)
                base_label = art_label.split("条")[0] + "条"
                art_no = cn_to_int(base_label[1:-1])
                first_body = am.group(2).strip()
                current_article = {
                    "articleNo": art_no,
                    "articleLabel": art_label,
                    "bookId": book_id,
                    "bookTitle": book_title,
                    "partTitle": part_title,
                    "chapterTitle": chapter_title or ("附则" if book_id == "book-8" else ""),
                    "sectionTitle": section_title,
                    "paragraphs": [],
                }
                if first_body:
                    current_article["paragraphs"].append({
                        "text": first_body,
                        "isSubItem": first_body.startswith(("（", "(")),
                        "hasProviso": bool(re.search(r"(但是|除外)", first_body)),
                    })
            elif current_article is not None:
                current_article["paragraphs"].append({
                    "text": line,
                    "isSubItem": line.startswith(("（", "(")),
                    "hasProviso": bool(re.search(r"(但是|除外)", line)),
                })

        flush_article()
        chaps = list(chapters_map.values())
        books_tree.append({
            "bookId": book_id,
            "bookTitle": book_title,
            "startArticle": chaps[0]["startArticle"] if chaps else 0,
            "endArticle": chaps[-1]["endArticle"] if chaps else 0,
            "articleCount": sum(c["articleCount"] for c in chaps),
            "chapters": chaps,
        })

    articles.sort(key=lambda a: a["articleNo"])
    by_no = {a["articleNo"]: a for a in articles}
    assert len(articles) == 1260, f"Expected 1260 Civil Code articles, got {len(articles)}"

    for art in articles:
        for target_no in art["cites"]:
            if target_no in by_no:
                by_no[target_no]["citedBy"].append(art["articleNo"])

    # 为 1-1260 每一条注入编章级必读配套司法解释与关联法 ID
    for art in articles:
        no = art["articleNo"]
        doc_ids: list[str] = []
        for r_start, r_end, ids in CHAPTER_COMPANION_RULES:
            if r_start <= no <= r_end:
                for did in ids:
                    if did not in doc_ids:
                        doc_ids.append(did)
        art["chapterCompanionDocIds"] = doc_ids

    return books_tree, articles


def parse_companion_docs(articles_by_no: dict[int, dict]) -> tuple[list[dict], int, int]:
    companion_docs: list[dict] = []
    item_lookup: dict[tuple[str, int], str] = {}
    interp_mounts = 0
    sister_mounts = 0

    for (
        doc_id,
        category,
        group_kind,
        short_title,
        doc_no,
        rel_path,
        official_url,
        related_books,
        overview,
        default_range,
    ) in COMPANION_DOC_SPECS:
        vmeta = COMPANION_VERSION_META.get(doc_id, {})
        family_id = str(vmeta.get("familyId") or doc_id)
        version_id = str(vmeta.get("versionId") or "")
        version_label = str(vmeta.get("versionLabel") or "")
        published_on = str(vmeta.get("publishedOn") or "")
        effective_from = vmeta.get("effectiveFrom")
        effective_until = vmeta.get("effectiveUntil")
        revision_note = str(vmeta.get("revisionNote") or "")
        is_repealed = bool(vmeta.get("isRepealed", False))

        raw = (RAW_DIR / rel_path).read_text(encoding="utf-8")
        header_part, _, body_part = raw.partition("<!-- INFO END -->")
        if not body_part:
            body_part = raw
        full_title = short_title
        for hl in header_part.splitlines():
            if hl.startswith("# "):
                full_title = hl[2:].strip()
                break

        section_title = ""
        sections_meta: list[dict] = []
        section_map: dict[str, dict] = {}
        items: list[dict] = []
        current_item: dict | None = None
        seq_counter = 0

        def flush_item() -> None:
            nonlocal current_item, interp_mounts, sister_mounts, seq_counter
            if not current_item:
                return
            seq_counter += 1
            text = "\n".join(current_item["lines"])
            explicit_refs = extract_code_refs(text, prefix_required=True)
            anchor_refs: set[int] = set()
            combined_context = f"{current_item['sectionTitle']} {text}"
            for kw, target_nos in INSTITUTION_ANCHORS:
                if kw in combined_context:
                    anchor_refs.update(target_nos)

            merged_refs = sorted(set(explicit_refs) | anchor_refs)

            # 对司法解释赋予代表条号关联（若未显式引用具体条号，挂载至该专项司解核心条文入口）
            if not merged_refs and group_kind == "interp":
                merged_refs = [default_range[0]]

            unique_id = f"{doc_id}-{seq_counter}"
            item_lookup[(doc_id, current_item["itemNo"])] = unique_id

            sec_name = current_item["sectionTitle"] or "正文"
            if sec_name not in section_map:
                section_map[sec_name] = {
                    "title": sec_name,
                    "startSeq": seq_counter,
                    "count": 0,
                }
                sections_meta.append(section_map[sec_name])
            section_map[sec_name]["count"] += 1

            explicit_set = set(explicit_refs)
            item_record = {
                "id": unique_id,
                "docId": doc_id,
                "familyId": family_id,
                "versionLabel": version_label,
                "effectiveFrom": effective_from,
                "effectiveUntil": effective_until,
                "groupKind": group_kind,
                "shortTitle": short_title,
                "fullTitle": full_title,
                "docNo": doc_no,
                "officialUrl": official_url,
                "articleLabel": current_item["articleLabel"],
                "itemNo": current_item["itemNo"],
                "sectionTitle": current_item["sectionTitle"],
                "content": text,
                "linkedArticles": merged_refs,
                "explicitArticles": sorted(explicit_set),
                "hasExplicitCite": bool(explicit_set),
                "isExplicitCite": bool(explicit_set),
            }
            items.append(item_record)

            # 将司解条文挂载进对应的民法典条文；单行法/程序法仅在命中制度锚点或显式引用时精细挂载避免刷屏
            if group_kind == "interp":
                for code_no in merged_refs:
                    if code_no in articles_by_no:
                        articles_by_no[code_no]["judicialInterpRefs"].append({
                            "id": unique_id,
                            "isExplicitCite": code_no in explicit_set,
                        })
                        interp_mounts += 1
            else:
                # 关联单行法与诉讼程序法：精准命中核心制度关键词时跨法挂载
                if explicit_refs or (anchor_refs and len(anchor_refs) <= 4):
                    for code_no in merged_refs[:4]:
                        if code_no in articles_by_no:
                            if unique_id not in articles_by_no[code_no]["sisterLawRefs"]:
                                articles_by_no[code_no]["sisterLawRefs"].append(unique_id)
                                sister_mounts += 1

            current_item = None

        for raw_line in body_part.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            hm = HEADING_RE.match(line)
            if hm:
                flush_item()
                section_title = hm.group(2).strip()
                continue
            am = ARTICLE_HEADER_RE.match(line)
            if am:
                flush_item()
                label = am.group(1)
                base_label = label.split("条")[0] + "条"
                no = cn_to_int(base_label[1:-1])
                first_body = am.group(2).strip()
                current_item = {
                    "itemNo": no,
                    "articleLabel": label,
                    "sectionTitle": section_title,
                    "lines": [first_body] if first_body else [],
                }
            elif current_item is not None:
                current_item["lines"].append(line)

        flush_item()
        companion_docs.append({
            "docId": doc_id,
            "familyId": family_id,
            "versionId": version_id,
            "versionLabel": version_label,
            "publishedOn": published_on,
            "effectiveFrom": effective_from,
            "effectiveUntil": effective_until,
            "effectiveInterval": "half_open_end",
            "revisionNote": revision_note,
            "isRepealed": is_repealed,
            "category": category,
            "groupKind": group_kind,
            "shortTitle": short_title,
            "fullTitle": full_title,
            "docNo": doc_no,
            "officialUrl": official_url,
            "relatedBooks": related_books,
            "overview": overview,
            "defaultCivilArticle": default_range[0],
            "itemCount": len(items),
            "sections": sections_meta,
            "items": items,
        })

    # 注入精选手工对点跨法域条文（确保新公司法15/23条、民诉法解释90/91条、民诉证据14/93条等100%精准置顶）
    for civil_no, pairs in DIRECT_SISTER_MOUNTS.items():
        if civil_no not in articles_by_no:
            continue
        existing = articles_by_no[civil_no]["sisterLawRefs"]
        for did, ino in reversed(pairs):
            uid = item_lookup.get((did, ino))
            if uid:
                if uid in existing:
                    existing.remove(uid)
                existing.insert(0, uid)
                sister_mounts += 1

    # 对每个民法典条文下的司解引用按显式引用优先排序去重
    for art in articles_by_no.values():
        seen = set()
        deduped = []
        art["judicialInterpRefs"].sort(key=lambda r: (not r["isExplicitCite"], r["id"]))
        for ref in art["judicialInterpRefs"]:
            if ref["id"] not in seen:
                seen.add(ref["id"])
                deduped.append(ref)
        art["judicialInterpRefs"] = deduped
        art["sisterLawRefs"] = art["sisterLawRefs"][:12]

    return companion_docs, interp_mounts, sister_mounts


def parse_cases(articles_by_no: dict[int, dict]) -> list[dict]:
    all_cases: list[dict] = []
    case_dir = RAW_DIR / "案例" / "民法典"

    for idx, md_path in enumerate(sorted(case_dir.glob("*.md"))):
        if md_path.name == "_index.md":
            continue
        raw = md_path.read_text(encoding="utf-8")
        _, _, body = raw.partition("<!-- INFO END -->")
        text = body or raw

        title = md_path.stem
        sections: dict[str, list[str]] = defaultdict(list)
        cur_sec = "header"
        sub_title = ""
        for line in text.splitlines():
            s = line.strip()
            if not s:
                continue
            if s.startswith("## "):
                h = s[3:].strip()
                if h in ("基本案情", "裁判要旨", "适用解析", "裁判结果", "典型意义"):
                    cur_sec = h
                else:
                    sub_title = h
                continue
            sections[cur_sec].append(s)

        facts = "\n".join(sections.get("基本案情", []))
        gist = "\n".join(sections.get("裁判要旨", []) or sections.get("裁判结果", []))
        # 开源合规：仅收录官方裁判基本案情与裁判要旨，不导入第三方「适用解析 / 法官解读」评论正文
        if not facts and not gist:
            continue

        linked = set()
        for sm in re.finditer(r"第([一二三四五六七八九十百千零〇两\d]+)条", raw):
            n = cn_to_int(sm.group(1))
            if 1 <= n <= 1260:
                linked.add(n)
        for kw, nos in INSTITUTION_ANCHORS:
            if kw in raw:
                linked.update(nos)

        case_obj = {
            "id": f"spc-civil-case-{idx + 1}",
            "source": "最高法《民法典》适用典型案例",
            "title": f"{title}" + (f"（{sub_title}）" if sub_title and sub_title != title else ""),
            "facts": facts,
            "holdingGist": gist,
            "analysis": "",
            "linkedArticles": sorted(linked),
            "isTeachingExample": False,
            "verifyUrl": "https://www.court.gov.cn/zixun/gengduo/104.html",
            "verifyLabel": "前往最高法典型案例专栏核验原文",
            "verifyQuery": sub_title or title,
        }
        all_cases.append(case_obj)

    all_cases.extend(EXTRA_AUTHORITATIVE_CASES)

    for c in all_cases:
        for art_no in c["linkedArticles"]:
            if art_no in articles_by_no:
                articles_by_no[art_no]["cases"].append({
                    "id": c["id"],
                    "source": c["source"],
                    "title": c["title"],
                    "holdingGist": c["holdingGist"],
                    "isTeachingExample": bool(c.get("isTeachingExample", False)),
                })

    return all_cases


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    books_tree, articles = parse_civil_code()
    by_no = {a["articleNo"]: a for a in articles}
    companion_docs, interp_mounts, sister_mounts = parse_companion_docs(by_no)
    cases = parse_cases(by_no)

    s_count = sum(1 for a in articles if a["importanceTier"] == "S")
    a_count = sum(1 for a in articles if a["importanceTier"] == "A")
    with_interp = sum(1 for a in articles if a["judicialInterpRefs"])
    with_sister = sum(1 for a in articles if a["sisterLawRefs"])
    total_companion_items = sum(d["itemCount"] for d in companion_docs)
    interp_doc_count = sum(1 for d in companion_docs if d["groupKind"] == "interp")
    sister_law_count = sum(1 for d in companion_docs if d["groupKind"] != "interp")

    corpus = {
        "version": "2026.12.09-open-v1.0.4",
        "stats": {
            "totalArticles": len(articles),
            "sTierCount": s_count,
            "aTierCount": a_count,
            "articlesWithJudicialInterp": with_interp,
            "articlesWithSisterLaw": with_sister,
            "companionDocCount": len(companion_docs),
            "interpDocCount": interp_doc_count,
            "sisterLawDocCount": sister_law_count,
            "companionItemCount": total_companion_items,
            "interpMountsCount": interp_mounts,
            "sisterMountsCount": sister_mounts,
            "caseCount": len(cases),
            "routeCount": len(THEMATIC_ROUTES),
            "sandboxCount": len(CLAIM_SANDBOX_CASES),
            "redlineClinicCount": len(CONTRACT_REDLINE_CLINICS),
        },
        "books": books_tree,
        "articles": articles,
        "companionDocs": companion_docs,
        "cases": cases,
        "thematicRoutes": THEMATIC_ROUTES,
        "claimSandboxes": CLAIM_SANDBOX_CASES,
        "redlineClinics": CONTRACT_REDLINE_CLINICS,
        "seedFlashcards": SEED_FLASHCARDS,
    }

    out_path = OUT_DIR / "corpus.json"
    out_path.write_text(json.dumps(corpus, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size_mb = out_path.stat().st_size / (1024 * 1024)
    print(f"Wrote {out_path} ({size_mb:.2f} MB)")
    print("Stats:", json.dumps(corpus["stats"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
