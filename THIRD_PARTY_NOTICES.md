# 第三方内容与开源依赖声明 (THIRD_PARTY_NOTICES)

## 1. 法律法规与司法解释文本

本项目收录的《中华人民共和国民法典》、全国人民代表大会及其常务委员会发布的法律、国务院行政法规，以及最高人民法院发布的司法解释文本，属于《中华人民共和国著作权法》第五条第一项规定的立法、行政、司法性质的官方文件。

- 原始 Markdown 排版文本最初参考整理自开源汇总项目 `LawRefBook/Laws`，具体版本与施行日期以国家法律法规数据库（https://flk.npc.gov.cn/）及最高人民法院公报（https://gongbao.court.gov.cn/）官方公布原文为准。
- 面向公开发布前，本项目已核查并移除原始案例目录中的第三方媒体/法官解读长文与 `## 适用解析` 评论段落，仅保留官方公布的典型案例基本案情、裁判要旨及最高人民法院官网核验入口链接。

## 2. 开源软件依赖

前端与服务端依赖由 `package.json` 及 `package-lock.json` 声明，核心依赖包括：

- `react` / `react-dom` (MIT)
- `lucide-react` (ISC)
- `tailwindcss` / `@tailwindcss/postcss` (MIT)
- `vite` / `vitest` / `esbuild` (MIT)
- `express` / `cors` / `compression` (MIT)
- `qrcode` (MIT)
- `typescript` (Apache-2.0)

## 3. 免责与核验提示

本工具面向法律实务研习与辅助测算用途，**不构成正式法律意见**。涉及个案起诉状、诉讼时效/除斥期间届满日（尤其是法定节假日与国务院年度调休安排）、LPR 历史期次利率及新旧法衔接适用时，请务必对照官方发布原文与裁判文书人工复核。
