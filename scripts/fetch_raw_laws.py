#!/usr/bin/env python3
"""
从开源权威法规库 (LawRefBook/Laws, 同步自国家法律法规数据库 flk.npc.gov.cn 及最高人民法院公报)
拉取《中华人民共和国民法典》全本及 13 部核心配套司法解释与最高法民法典典型案例原始 Markdown。
"""
import base64
import json
import subprocess
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"

CIVIL_CODE_FILES = [
    "民法典/_index.md",
    "民法典/总则.md",
    "民法典/物权编.md",
    "民法典/合同编.md",
    "民法典/人格权编.md",
    "民法典/婚姻家庭编.md",
    "民法典/继承编.md",
    "民法典/侵权责任编.md",
    "民法典/附则.md",
]

INTERP_FILES = [
    "司法解释/最高人民法院关于适用《民法典》时间效力的若干规定(2020-12-29).md",
    "司法解释/最高人民法院关于适用《民法典》总则编若干问题的解释(2022-02-24).md",
    "司法解释/最高人民法院关于适用《民法典》物权编的解释（一）(2020-12-29).md",
    "司法解释/最高人民法院关于审理建筑物区分所有权纠纷案件适用法律若干问题的解释(2020-12-29).md",
    "司法解释/最高人民法院关于适用《民法典》有关担保制度的解释(2020-12-31).md",
    "司法解释/最高人民法院关于适用《民法典》合同编通则若干问题的解释(2023-12-04).md",
    "司法解释/最高人民法院关于审理买卖合同纠纷案件适用法律问题的解释(2020-12-29).md",
    "司法解释/最高人民法院关于审理商品房买卖合同纠纷案件适用法律若干问题的解释(2020-12-29).md",
    "司法解释/最高人民法院关于审理民间借贷案件适用法律若干问题的规定(2020-12-29).md",
    "司法解释/最高人民法院关于审理城镇房屋租赁合同纠纷案件具体应用法律若干问题的解释(2020-12-29).md",
    "司法解释/最高人民法院关于审理融资租赁合同纠纷案件适用法律问题的解释(2020-12-29).md",
    "司法解释/最高人民法院关于审理建设工程施工合同纠纷案件适用法律问题的解释（一）(2020-12-29).md",
    "司法解释/最高人民法院关于审理技术合同纠纷案件适用法律若干问题的解释(2020-12-29).md",
    "司法解释/最高人民法院关于审理网络消费纠纷案件适用法律若干问题的规定（一）(2022-03-01).md",
    "司法解释/最高人民法院关于审理使用人脸识别技术处理个人信息相关民事案件适用法律若干问题的规定(2021-07-27).md",
    "司法解释/最高人民法院关于审理利用信息网络侵害人身权益民事纠纷案件适用法律若干问题的规定(2020-12-29).md",
    "司法解释/最高人民法院关于确定民事侵权精神损害赔偿责任若干问题的解释(2020-12-29).md",
    "司法解释/最高人民法院关于适用《民法典》婚姻家庭编的解释（一）(2020-12-29).md",
    "司法解释/最高人民法院关于适用《民法典》婚姻家庭编的解释（二）(2025-01-15).md",
    "司法解释/最高人民法院关于审理涉彩礼纠纷案件适用法律若干问题的规定(2024-01-17).md",
    "司法解释/最高人民法院关于适用《民法典》继承编的解释（一）(2020-12-29).md",
    "司法解释/最高人民法院关于适用《民法典》侵权责任编的解释（一）(2024-09-25).md",
    "司法解释/最高人民法院关于审理人身损害赔偿案件适用法律若干问题的解释(2022-04-24).md",
    "司法解释/最高人民法院关于审理医疗损害责任纠纷案件适用法律若干问题的解释(2020-12-29).md",
    "司法解释/最高人民法院关于审理道路交通事故损害赔偿案件适用法律若干问题的解释(2020-12-29).md",
    "司法解释/最高人民法院关于民事诉讼证据的若干规定(2019-12-25).md",
    "司法解释/最高人民法院关于知识产权民事诉讼证据的若干规定(2020-11-16).md",
    "司法解释/最高人民法院关于适用《民事诉讼法》的解释(2022-04-01).md",
]

SISTER_LAW_FILES = [
    "民法商法/公司法(2023-12-29).md",
    "民法商法/合伙企业法(2006-08-27).md",
    "民法商法/企业破产法(2006-08-27).md",
    "民法商法/消费者权益保护法(2013-10-25).md",
    "行政法规/消费者权益保护法实施条例(2024-03-15).md",
    "民法商法/电子商务法(2018-08-31).md",
    "民法商法/著作权法(2020-11-11).md",
    "民法商法/商标法(2026-06-26).md",
    "经济法/反不正当竞争法(2025-06-27).md",
    "行政法/个人信息保护法(2021-08-20).md",
    "诉讼与非诉讼程序法/民事诉讼法(2023-09-01).md",
    "诉讼与非诉讼程序法/仲裁法(2025-09-12).md",
]

CASE_FILES = [
    "案例/民法典/五种遗嘱形式已不足 打印遗嘱如何写才有效.md",
    "案例/民法典/婚前隐瞒重大疾病 配偶可申请撤销婚姻.md",
    "案例/民法典/常某某诉许某网络服务合同案.md",
    "案例/民法典/张某某诉某物业公司等财产损害赔偿案.md",
    "案例/民法典/张甲诉上海市闵行区民政局法定继承案.md",
    "案例/民法典/徐某某诉张某某婚姻家庭案.md",
    "案例/民法典/无偿搭乘亲友出事故 依法减轻赔偿责任.md",
    "案例/民法典/某某公司申请执行李某某承揽合同案.md",
    "案例/民法典/某海外代购公司诉某商业通讯报社、某门户网站侵犯名誉权案.md",
    "案例/民法典/株洲工商银行某支行诉株洲某金属材料公司等金融借款合同案.md",
    "案例/民法典/游戏“外挂脚本”被封号 玩家起诉游戏公司被驳回.md",
    "案例/民法典/石某某诉A医院医疗服务合同案.md",
    "案例/民法典/自愿参加体育活动 意外受伤谁担责.md",
    "案例/民法典/高某诉某农业有限公司农村土地承包合同案.md",
]


def fetch_github_file(repo_path: str) -> str:
    encoded = "/".join(urllib.parse.quote(part, safe="") for part in repo_path.split("/"))
    last_err = None
    for attempt in range(6):
        try:
            out = subprocess.check_output(
                ["gh", "api", f"repos/LawRefBook/Laws/contents/{encoded}"],
                text=True,
                stderr=subprocess.PIPE,
                timeout=20,
            )
            payload = json.loads(out)
            content_b64 = payload["content"]
            return base64.b64decode(content_b64).decode("utf-8")
        except Exception as err:
            last_err = err
            time.sleep(1.2 * (attempt + 1))
    raise RuntimeError(f"Failed to fetch {repo_path}: {last_err}")


def fetch_one(rel: str) -> str:
    dest = RAW_DIR / rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 20:
        return f"Cached: {rel}"
    text = fetch_github_file(rel)
    dest.write_text(text, encoding="utf-8")
    return f"Fetched: {rel} ({len(text)} chars)"


def main() -> None:
    all_files = CIVIL_CODE_FILES + INTERP_FILES + SISTER_LAW_FILES + CASE_FILES
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {pool.submit(fetch_one, rel): rel for rel in all_files}
        for fut in as_completed(futures):
            print(fut.result(), flush=True)
    print(f"Done. Total files ready: {len(all_files)}", flush=True)


if __name__ == "__main__":
    main()
