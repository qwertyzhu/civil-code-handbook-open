# 民法典实务研习手册 (`civil-code-handbook-open`)

[![License: MIT](https://img.shields.io/badge/License-MIT-A32B2B.svg)](./LICENSE)

面向民商事法律实务与研习场景的本地优先法典工作台，支持《中华人民共和国民法典》1,260 条与配套司法解释、单行法、程序证据法同屏对照、版本效力按日判定、简称条号直达检索、纯公历期间/分场景利息测算，以及可选的自托管跨端同步与 AI 问答。

- **在线静态演示（GitHub Pages）**：https://qwertyzhu.github.io/civil-code-handbook-open/（纯前端静态运行，笔记与进度仅存你自己的浏览器本地；无后端、无预置密钥）
- **单文件本地版下载**：可在 [Releases](https://github.com/qwertyzhu/civil-code-handbook-open/releases) 下载 `civil-code-handbook-v1.0.3-standalone.html`（显示标签：民法典实务研习手册单文件本地版 HTML），双击用浏览器直接打开使用。

## 联网与离线边界说明

本工具采用 **本地优先（Local-First）** 设计，**并非**“全部功能完全离线”，具体边界如下：

| 模块 | 离线可用性 | 数据去向 |
| :--- | :--- | :--- |
| 法典/司解/单行法查阅、检索、划线、笔记、闪卡、沙盘与速算器 | 单文件本地版（`file://`）或 **HTTPS / `localhost`** 缓存就绪后可断网使用 | 仅存本机浏览器 IndexedDB / LocalStorage |
| 普通局域网 HTTP 访问（如 `http://192.168.x.x:3721`） | 浏览器安全策略不启用 Service Worker 离线缓存（普通访问模式） | 笔记仍存本机，可连接同源 SQLite 同步 |
| AI 实务问答 | 需连接外部云端 API（或本机/局域网 Ollama） | **默认仅发送公开法源**（编号 `S1/S2...` 可核验依据）；个人笔记默认不外发，须逐条显式勾选且与公开会话硬隔离；显式 API Key 按标准化目标 URL 绑定，切换服务商或修改地址自动清空 |
| 跨端实时同步、Notion / WebDAV / Gist 备份 | 需联网 | 仅在用户主动配置目标地址与令牌后发送至对应服务 |

> **保密提醒**：若使用外部云端或自定义兼容 AI 接口，请勿勾选或粘贴未脱敏的客户卷宗、当事人身份证号、银行账号及未公开和解底价。

## 核心特性

1. **大民商法典与版本效力管理**：
   - 完整收录《中华人民共和国民法典》1,260 条原文（支持但书、任意性规范与法定期限高亮，旧法条号沿革反查）。
   - 收录 **40 组法源 / 41 个版本**（25 部最高法配套司法解释 + 16 个单行法与诉讼证据程序法版本，含现行 `2019修正` 与待施行 `2026修订（2027-01-01起）` 两版《商标法》）。
   - 采用半开区间 `[effectiveFrom, effectiveUntil)` 判定效力状态，全局「效力基准日」贯穿法规库、同屏对照、全局检索与 AI 助教；未登记施行日（`unknown`）的一律标示「效力待核实」且不进入 AI 默认「施行中」挂载，待施行/历史版本自动标注或隔离。
   - 逐边精确区分司法解释「直引民法典条文」与「制度关键词联动」。
2. **简称条号直达检索（`Ctrl/Cmd + K`）**：
   - 支持全角/半角、中文数字、书名号及 `之X` 后缀，例如 `公司法23`、`公司法 第２３条`、`《公司法》第二十三条`、`通则解释65`、`民诉解释90`、`合同法52`。
   - 严格区分主法与对应司法解释（如 `民诉法` 与 `民诉解释`），并严格隔离筛选标签范围。
3. **纯公历期间与分场景利息速算**：
   - 期间测算采用纯公历年/月/日算法（月末自动截断，无时区偏移），撤销权强制双线对比（知悉/终止线 vs 5 年最长线），明确提示输出为「基础测算日期，未自动顺延法定节假日/调休」。
   - 利息测算区分普通民事、买卖未约定（`1.3–1.5× LPR` 区间，自动拦截 `2019-08-20` 时期与日期矛盾）、民间借贷有约定（约定利率与 4 倍上限分离；`2020-08-20` 前旧案依第 31 条拦截确定诉请并输出分段核实说明）、民间借贷未约定（严禁套用 4 倍上限）及判决迟延履行（独立核对执行基数）；绝不静默默认 LPR 或把 `0` 替换为默认值，日期颠倒禁止复制。
4. **主动研习与温和 PWA 更新**：
   - 「今日 15 分钟研习闭环」动态监听闪卡到期时间、窗口聚焦与页面可见性，锁定本轮最多 5 张 ID 防止后台同步插队误评分，切卡自动遮盖背面。
   - Service Worker 禁止 install 期静默 `skipWaiting()` 与强制整页刷新，预缓存严格校验 MIME 与 `corpus.json` 结构并在失败时原子清理不污染旧缓存，新版本就绪后仅展示非阻塞更新条。
5. **纸墨（浅色）与墨夜（深色）「案头书」阅读体验**：
   - 遵循系统主题或手动切换浅色/深色模式，使用系统原生衬线/无衬线字体栈，不捆绑体积庞大的中文字体或重型 UI 框架。

## 环境要求与快速启动

- **Node.js**：`>= 22.13.0`（使用内置 `node:sqlite`；兼容 Docker `node:22-alpine` 与 Node 24/26）
- **Python**：`>= 3.10`（仅在重新运行 `npm run build:data` 生成语料时需要）

```bash
npm ci
# 运行全量 Vitest 单测
npm test
# 可选：从 data/raw/ 重新构建 public/data/corpus.json（请勿手改 corpus.json）
npm run build:data
# 构建前端并在 ./release/ 生成单文件本地版 HTML 与 Docker 零依赖部署包
npm run build
# 启动本地同步与 AI 网关服务（默认端口 3721）
npm start
```

> 可通过 `HANDBOOK_OUTPUT_DIR=/path/to/dir npm run build` 指定发布包输出目录。

## Docker / NAS 自托管部署

复制 `.env.example` 为 `.env` 按需填写配置后启动：

```bash
cp .env.example .env
npm run build
docker compose up -d
```

> **默认安全提示**：`docker-compose.yml` 默认仅映射 `127.0.0.1:3721:3721`（本机环回地址）。如需在局域网或 NAS 跨设备访问，请先在 `.env` 中设置强随机 `HUB_ACCESS_TOKEN`，再将端口改为 `3721:3721`。

或直接将 `npm run build` 生成的 `release/docker-bundle/` 上传至 NAS / Linux 服务器，基于 `node:22-alpine` 运行 `docker compose up -d`。

### 常用环境变量

- `HUB_ACCESS_TOKEN`：访问令牌。留空时免鉴权（启动会输出警告），**切勿将免鉴权实例暴露到公网**。
- `CORS_ORIGINS`：额外允许的跨域来源列表（逗号分隔完整 origin）。
- `BACKUP_DIR`：本机目录备份允许的根目录（默认 `STORAGE_DIR`）。
- `WEBDAV_URL` / `WEBDAV_ALLOWLIST`：WebDAV 默认地址与允许列表（不跟随重定向）。
- `AI_PROVIDER` / `AI_BASE_URL` / `AI_MODEL` / `AI_API_KEY`：服务端托管 AI 配置（仅用于匹配的上游地址）。
- `NOTION_TOKEN` / `NOTION_HUB_PAGE_URL` / `NOTION_NOTES_DB_URL` / `NOTION_PROXY_URL`：可选 Notion 归档与显式代理配置（默认全部留空）。

## 数据与开源许可

- **源代码许可**：基于 [MIT License](./LICENSE) 开源。
- **法规语料与第三方声明**：代码许可不自动覆盖法规与第三方内容；官方公开文件依据与第三方依赖详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
