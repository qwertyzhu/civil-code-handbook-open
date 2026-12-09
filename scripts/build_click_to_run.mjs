#!/usr/bin/env node
/**
 * 生成两种开源发布交付物（默认输出至 ./release/，可通过 HANDBOOK_OUTPUT_DIR 指定目录）：
 * 1. 民法典实务研习手册.html — 内嵌 CSS + IIFE JS + 全量法典与配套司解语料的单文件 HTML
 *    （支持双击离线查阅法典与记录本地笔记；AI 问答、Notion/WebDAV 备份与跨端同步需联网）。
 * 2. docker-bundle/ — 零外部依赖的 Node Docker Compose 部署包（server.mjs + dist + 示例配置），
 *    适配任意支持 node:22-alpine（Node >= 22.13）的 NAS 或 Linux 服务器。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = path.resolve(__dirname, '..');
const OUTPUT_DIR = process.env.HANDBOOK_OUTPUT_DIR
  ? path.resolve(process.env.HANDBOOK_OUTPUT_DIR)
  : path.join(PROJECT_DIR, 'release');
const DIST_ASSETS_DIR = path.join(PROJECT_DIR, 'dist', 'assets');
const CORPUS_PATH = path.join(PROJECT_DIR, 'public', 'data', 'corpus.json');
const SVG_ICON_PATH = path.join(PROJECT_DIR, 'public', 'icon.svg');

function escapeForInlineScript(str) {
  return str.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
}

async function buildStandaloneHtml() {
  const cssFiles = fs.readdirSync(DIST_ASSETS_DIR).filter((f) => f.endsWith('.css'));
  if (cssFiles.length === 0) {
    throw new Error('请先运行 vite build 生成 CSS 资源');
  }
  const cssContent = cssFiles
    .map((f) => fs.readFileSync(path.join(DIST_ASSETS_DIR, f), 'utf-8'))
    .join('\n');

  const bundleResult = await esbuild.build({
    entryPoints: [path.join(PROJECT_DIR, 'src', 'main.tsx')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    minify: true,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    define: {
      'import.meta.env.PROD': 'false',
      'process.env.NODE_ENV': '"production"',
    },
  });
  const jsCode = bundleResult.outputFiles[0].text;

  const corpusRaw = fs.readFileSync(CORPUS_PATH, 'utf-8');
  const svgRaw = fs.readFileSync(SVG_ICON_PATH, 'utf-8');
  const svgBase64 = Buffer.from(svgRaw, 'utf-8').toString('base64');

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="theme-color" content="#F4F1E9" />
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${svgBase64}" />
  <title>民法典实务研习手册（单文件本地版）</title>
  <script>(function(){try{var t=localStorage.getItem('civil_code_theme_v1')||'system';var d=t==='dark'||(t==='system'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light';}catch(e){}})();</script>
  <style>${cssContent}</style>
</head>
<body class="antialiased">
  <div id="root"></div>
  <script>window.__INLINE_CORPUS__=${escapeForInlineScript(corpusRaw)};</script>
  <script>${escapeForInlineScript(jsCode)}</script>
</body>
</html>`;

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const htmlName = '民法典实务研习手册.html';
  const targetPath = path.join(OUTPUT_DIR, htmlName);
  fs.writeFileSync(targetPath, html, 'utf-8');

  const sizeMb = (Buffer.byteLength(html, 'utf-8') / (1024 * 1024)).toFixed(2);
  console.log(`✓ 单文件本地版 HTML 已生成 (${sizeMb} MB): ${targetPath}`);
}

async function buildDockerDeployBundle() {
  const bundleDir = path.join(OUTPUT_DIR, 'docker-bundle');
  fs.rmSync(bundleDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(bundleDir, 'storage', 'auto-backups'), { recursive: true });

  await esbuild.build({
    entryPoints: [path.join(PROJECT_DIR, 'server', 'index.mjs')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: ['node22'],
    outfile: path.join(bundleDir, 'server.mjs'),
    external: ['node:*'],
    banner: {
      js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
    },
  });

  fs.cpSync(path.join(PROJECT_DIR, 'dist'), path.join(bundleDir, 'dist'), {
    recursive: true,
  });

  const composeYaml = `services:
  civil-code-hub:
    image: node:22-alpine
    container_name: civil-code-handbook
    restart: unless-stopped
    working_dir: /app
    command: ["node", "server.mjs"]
    ports:
      # 默认仅绑定本机环回地址；如需局域网 / NAS 跨设备访问，请先填写强随机 HUB_ACCESS_TOKEN，再改为 "3721:3721"
      - "127.0.0.1:3721:3721"
    environment:
      - TZ=Asia/Shanghai
      - PORT=3721
      - STORAGE_DIR=/app/storage
      # 强烈建议在非私密局域网或反向代理公网暴露时设置访问令牌
      - HUB_ACCESS_TOKEN=
      # 可选：自定义跨域允许列表（逗号分隔完整 origin）
      - CORS_ORIGINS=
      # 可选：AI 问答服务端托管配置（也可在网页端设置中保存）
      - AI_PROVIDER=deepseek
      - AI_BASE_URL=https://api.deepseek.com/v1
      - AI_MODEL=deepseek-chat
      - AI_API_KEY=
      # 可选：Notion 同步配置（仅当用户自行填写时生效）
      - NOTION_HUB_PAGE_URL=
      - NOTION_NOTES_DB_URL=
      - NOTION_TOKEN=
      # 可选：若访问 api.notion.com 或海外模型需经代理，显式填写代理地址
      - NOTION_PROXY_URL=
    volumes:
      - ./:/app
`;
  fs.writeFileSync(path.join(bundleDir, 'docker-compose.yml'), composeYaml, 'utf-8');

  const guideMd = `# Docker / NAS 零依赖部署说明

本目录包含预打包好的 \`server.mjs\` 与静态资源 \`dist/\`，直接基于 \`node:22-alpine\`（Node >= 22.13）启动，无需在目标机器执行 \`npm install\`。

## 部署步骤

1. 将本目录下全部文件上传至服务器或 NAS 目录（例如 \`/docker/civil-code-handbook\`）。
2. 按需在 \`docker-compose.yml\` 中配置 \`HUB_ACCESS_TOKEN\`、AI 或 Notion 环境变量（均默认留空）。**若需局域网/NAS 跨设备访问，请先填写强随机 \`HUB_ACCESS_TOKEN\`，再将端口映射改为 \`"3721:3721"\`**。
3. 启动服务：\`docker compose up -d\`（或在 NAS Docker 图形界面导入项目）。
4. 本机访问 \`http://127.0.0.1:3721\`（修改端口绑定后可通过 \`http://<your-server-ip>:3721\` 访问）。

> **离线缓存说明**：浏览器仅在 **HTTPS** 或 \`http://localhost\` 安全上下文下启用 Service Worker 离线 PWA 缓存；普通局域网 HTTP 仍可正常同步与本地保存笔记，但无断网页面缓存。AI 问答、Notion/WebDAV/Gist 备份及跨端同步功能均需联网。
`;
  fs.writeFileSync(path.join(bundleDir, 'DEPLOY.md'), guideMd, 'utf-8');
  console.log(`✓ Docker 零依赖部署包已生成: ${bundleDir}`);
}

await buildStandaloneHtml();
await buildDockerDeployBundle();
