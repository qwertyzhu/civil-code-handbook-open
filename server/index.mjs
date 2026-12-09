import express from 'express';
import compression from 'compression';
import cors from 'cors';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { prepareSnapshotUpdate } from './syncSnapshots.mjs';
import { allowedCorsOrigin, hasHubAccess } from './hubAccess.mjs';
import {
  DEFAULT_OLLAMA_URL,
  isInsideDirectory,
  normalizeHttpBase,
  resolveBackupDirectory,
  resolveWebdavBase,
  writeBackupFile,
} from './hubDestinations.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = fs.existsSync(path.join(__dirname, 'dist'))
  ? __dirname
  : path.resolve(__dirname, '..');
const DIST_DIR = process.env.DIST_DIR
  ? path.resolve(process.env.DIST_DIR)
  : path.join(ROOT_DIR, 'dist');
const STORAGE_DIR = process.env.STORAGE_DIR
  ? path.resolve(process.env.STORAGE_DIR)
  : path.join(__dirname, 'storage');
const AUTO_BACKUP_DIR = path.join(STORAGE_DIR, 'auto-backups');
const BACKUP_ROOT = path.resolve(process.env.BACKUP_DIR || STORAGE_DIR);
fs.mkdirSync(STORAGE_DIR, { recursive: true });
fs.mkdirSync(AUTO_BACKUP_DIR, { recursive: true });

let getWorkspaceRow;
let saveWorkspaceRow;
let getSystemSetting;
let saveSystemSetting;
let storageEngineLabel = 'node:sqlite (WAL)';

try {
  const sqliteMod = await import('node:sqlite');
  const db = new sqliteMod.DatabaseSync(
    path.join(STORAGE_DIR, 'civil_code_handbook.sqlite')
  );
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS sync_workspaces (
      sync_key TEXT PRIMARY KEY,
      snapshot_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS hub_settings (
      setting_key TEXT PRIMARY KEY,
      setting_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  const getWsStmt = db.prepare(
    'SELECT snapshot_json, updated_at FROM sync_workspaces WHERE sync_key = ?'
  );
  const putWsStmt = db.prepare(`
    INSERT INTO sync_workspaces (sync_key, snapshot_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(sync_key) DO UPDATE SET
      snapshot_json = excluded.snapshot_json,
      updated_at = excluded.updated_at
  `);
  const getSetStmt = db.prepare(
    'SELECT setting_json FROM hub_settings WHERE setting_key = ?'
  );
  const putSetStmt = db.prepare(`
    INSERT INTO hub_settings (setting_key, setting_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(setting_key) DO UPDATE SET
      setting_json = excluded.setting_json,
      updated_at = excluded.updated_at
  `);

  getWorkspaceRow = (key) => getWsStmt.get(key);
  saveWorkspaceRow = (key, jsonStr, ts) => putWsStmt.run(key, jsonStr, ts);
  getSystemSetting = (key) => {
    const r = getSetStmt.get(key);
    return r ? JSON.parse(r.setting_json) : null;
  };
  saveSystemSetting = (key, obj) =>
    putSetStmt.run(key, JSON.stringify(obj), Date.now());
} catch {
  storageEngineLabel = 'atomic-json-fs (NAS RAID)';
  const fallbackPath = path.join(STORAGE_DIR, 'hub_database.json');
  const readAll = () => {
    if (!fs.existsSync(fallbackPath)) return { workspaces: {}, settings: {} };
    try {
      return JSON.parse(fs.readFileSync(fallbackPath, 'utf-8'));
    } catch {
      return { workspaces: {}, settings: {} };
    }
  };
  const writeAll = (data) => {
    const tmp = `${fallbackPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmp, fallbackPath);
  };
  getWorkspaceRow = (key) => readAll().workspaces?.[key] || null;
  saveWorkspaceRow = (key, jsonStr, ts) => {
    const d = readAll();
    d.workspaces = d.workspaces || {};
    d.workspaces[key] = { snapshot_json: jsonStr, updated_at: ts };
    writeAll(d);
  };
  getSystemSetting = (key) => readAll().settings?.[key] || null;
  saveSystemSetting = (key, obj) => {
    const d = readAll();
    d.settings = d.settings || {};
    d.settings[key] = obj;
    writeAll(d);
  };
}

function localDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function writeNasAutoBackupFiles(syncKey, snapshot) {
  try {
    const safeKey = String(syncKey || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    const day = localDateKey();
    fs.writeFileSync(
      path.join(AUTO_BACKUP_DIR, `latest_${safeKey}.json`),
      JSON.stringify(snapshot, null, 2),
      'utf-8'
    );
    fs.writeFileSync(
      path.join(AUTO_BACKUP_DIR, `archive_${safeKey}_${day}.json`),
      JSON.stringify(snapshot, null, 2),
      'utf-8'
    );

    const activeNotes = Object.values(snapshot.notes || {})
      .filter((n) => !n.deletedAt)
      .sort((a, b) => a.articleNo - b.articleNo);
    const mdLines = [
      `# 民法典实务研习手册 · 自动归档 (${safeKey})`,
      `> 自动归档时间：${new Date().toLocaleString('zh-CN')} ｜ 实务笔记数：${activeNotes.length} 篇`,
      '',
    ];
    for (const n of activeNotes) {
      mdLines.push(
        `## 第${n.articleNo}条 — ${n.title || n.category} [${n.category}]`,
        n.sourceUrl ? `- 参考链接：${n.sourceUrl}` : '',
        '',
        n.content,
        '',
        '---',
        ''
      );
    }
    fs.writeFileSync(
      path.join(AUTO_BACKUP_DIR, `民法典实务笔记自动归档_${safeKey}.md`),
      mdLines.filter((x) => x !== '').join('\n'),
      'utf-8'
    );
  } catch {
    // ignore disk backup error
  }
}

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(nets)) {
    for (const iface of list || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }
  return ips;
}

// SSE 实时推送订阅池：手机翻页/记笔记后电脑端毫秒级收到跨端接力通知
const sseClients = new Map(); // syncKey -> Set<res>

function broadcastUpdate(syncKey, cursor, senderDeviceId) {
  const subs = sseClients.get(syncKey);
  if (!subs || subs.size === 0) return;
  const payload = JSON.stringify({ type: 'cursor_updated', cursor, senderDeviceId, ts: Date.now() });
  for (const res of subs) {
    try {
      res.write(`data: ${payload}\n\n`);
    } catch {
      subs.delete(res);
    }
  }
}

const app = express();
const PORT = Number(process.env.PORT || 3721);
const HUB_ACCESS_TOKEN = process.env.HUB_ACCESS_TOKEN?.trim();

app.use('/api', cors((req, callback) => {
  const origin = allowedCorsOrigin(req.get('Origin'), `${req.protocol}://${req.get('Host')}`, process.env.CORS_ORIGINS);
  callback(null, { origin });
}));
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  const eventToken = /^\/events\/[^/]+\/?$/i.test(req.path) ? req.query.token : undefined;
  if (!hasHubAccess(HUB_ACCESS_TOKEN, req.get('Authorization'), eventToken)) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    return res.status(401).json({ ok: false, error: 'Hub access token required' });
  }
  return next();
});
app.use(
  compression({
    filter: (req, res) => {
      if (
        req.path.startsWith('/api/events') ||
        req.path.startsWith('/api/ai/chat') ||
        String(res.getHeader('Content-Type') || '').includes('text/event-stream')
      ) {
        return false;
      }
      return compression.filter(req, res);
    },
  })
);
app.use(express.json({ limit: '10mb' }));

app.get('/api/health', (_req, res) => {
  const lanIps = getLanAddresses();
  res.json({
    ok: true,
    engine: storageEngineLabel,
    port: PORT,
    lanUrls: lanIps.map((ip) => `http://${ip}:${PORT}`),
    timestamp: Date.now(),
  });
});

app.get('/api/events/:syncKey', (req, res) => {
  const syncKey = String(req.params.syncKey || 'default').trim().slice(0, 80);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  if (!sseClients.has(syncKey)) {
    sseClients.set(syncKey, new Set());
  }
  sseClients.get(syncKey).add(res);
  res.write(`data: ${JSON.stringify({ type: 'connected', ts: Date.now() })}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.get(syncKey)?.delete(res);
  });
});

app.get('/api/sync/:syncKey', (req, res) => {
  const syncKey = String(req.params.syncKey || 'default').trim().slice(0, 80);
  const row = getWorkspaceRow(syncKey);
  if (!row) {
    return res.json({ ok: true, snapshot: null });
  }
  return res.json({
    ok: true,
    snapshot: JSON.parse(row.snapshot_json),
    updatedAt: row.updated_at,
  });
});

app.post('/api/sync/:syncKey', (req, res) => {
  const syncKey = String(req.params.syncKey || 'default').trim().slice(0, 80);
  const incoming = req.body?.snapshot;
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    return res.status(400).json({ ok: false, error: 'Invalid snapshot payload' });
  }
  const existingRow = getWorkspaceRow(syncKey);
  const { changed, snapshot, updatedAt } = prepareSnapshotUpdate(existingRow, syncKey, incoming, undefined, req.body?.noteBases);
  if (changed) {
    saveWorkspaceRow(syncKey, JSON.stringify(snapshot), updatedAt);
    writeNasAutoBackupFiles(syncKey, snapshot);
    const senderDev = String(req.headers['x-device-id'] || incoming.cursor?.deviceId || '');
    broadcastUpdate(syncKey, snapshot.cursor, senderDev);
  }

  return res.json({
    ok: true,
    snapshot,
    updatedAt,
  });
});

// ================== 多平台云备份网关：Notion 直连 / WebDAV 第三方网盘 / 本机网盘目录 ==================


// ==================== Notion API 网络通道（支持直连 + 显式环境变量代理） ====================
function parseProxyTarget(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const withScheme = /^[a-z0-9+.-]+:\/\//i.test(s) ? s : `http://${s}`;
  try {
    const u = new URL(withScheme);
    const scheme = u.protocol.replace(':', '').toLowerCase();
    const defaultPort = scheme.startsWith('socks') ? 1080 : 8080;
    return {
      scheme,
      host: u.hostname,
      port: Number(u.port) || defaultPort,
    };
  } catch {
    return null;
  }
}

function getNotionProxyCandidates() {
  const out = [];
  const seen = new Set();
  const add = (raw) => {
    const parsed = parseProxyTarget(raw);
    if (!parsed) return;
    const key = `${parsed.scheme}://${parsed.host}:${parsed.port}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(parsed);
    }
  };
  if (process.env.NOTION_PROXY_URL) add(process.env.NOTION_PROXY_URL);
  if (process.env.HTTPS_PROXY) add(process.env.HTTPS_PROXY);
  if (process.env.HTTP_PROXY) add(process.env.HTTP_PROXY);
  return out;
}

function openHttpConnectTunnel(proxyHost, proxyPort, targetHost, targetPort, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: proxyHost, port: proxyPort });
    let buf = Buffer.alloc(0);
    let done = false;
    const fail = (err) => {
      if (done) return;
      done = true;
      sock.destroy();
      reject(err);
    };
    const timer = setTimeout(() => fail(new Error(`HTTP CONNECT timeout (${proxyHost}:${proxyPort})`)), timeoutMs);
    sock.on('error', (err) => { clearTimeout(timer); fail(err); });
    sock.on('close', () => { clearTimeout(timer); fail(new Error('HTTP CONNECT closed prematurely')); });
    sock.on('connect', () => {
      sock.write(
        `CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\nProxy-Connection: Keep-Alive\r\n\r\n`
      );
    });
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const idx = buf.indexOf('\r\n\r\n');
      if (idx === -1) {
        if (buf.length > 4096) {
          clearTimeout(timer);
          fail(new Error('HTTP CONNECT header too large'));
        }
        return;
      }
      clearTimeout(timer);
      sock.removeListener('data', onData);
      const headerStr = buf.slice(0, idx).toString('latin1');
      const statusLine = headerStr.split('\r\n')[0] || '';
      if (!/^HTTP\/1\.[01]\s+200\b/i.test(statusLine)) {
        return fail(new Error(`HTTP CONNECT rejected: ${statusLine}`));
      }
      const leftover = buf.slice(idx + 4);
      if (leftover.length > 0) sock.unshift(leftover);
      done = true;
      sock.removeAllListeners('close');
      sock.removeAllListeners('error');
      resolve(sock);
    };
    sock.on('data', onData);
  });
}

function openSocks5Tunnel(proxyHost, proxyPort, targetHost, targetPort, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: proxyHost, port: proxyPort });
    let buf = Buffer.alloc(0);
    let stage = 0;
    let done = false;
    const fail = (err) => {
      if (done) return;
      done = true;
      sock.destroy();
      reject(err);
    };
    const timer = setTimeout(() => fail(new Error(`SOCKS5 timeout (${proxyHost}:${proxyPort})`)), timeoutMs);
    sock.on('error', (err) => { clearTimeout(timer); fail(err); });
    sock.on('close', () => { clearTimeout(timer); fail(new Error('SOCKS5 closed prematurely')); });
    sock.on('connect', () => {
      sock.write(Buffer.from([0x05, 0x01, 0x00]));
    });
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === 0) {
        if (buf.length < 2) return;
        if (buf[0] !== 0x05 || buf[1] !== 0x00) {
          clearTimeout(timer);
          return fail(new Error(`SOCKS5 greeting rejected: ${buf[0]}/${buf[1]}`));
        }
        buf = buf.slice(2);
        stage = 1;
        const hostBuf = Buffer.from(targetHost, 'utf8');
        const portBuf = Buffer.alloc(2);
        portBuf.writeUInt16BE(targetPort, 0);
        sock.write(
          Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf])
        );
      }
      if (stage === 1) {
        if (buf.length < 4) return;
        if (buf[0] !== 0x05 || buf[1] !== 0x00) {
          clearTimeout(timer);
          return fail(new Error(`SOCKS5 connect failed: REP=${buf[1]}`));
        }
        const atyp = buf[3];
        let needed = 0;
        if (atyp === 0x01) needed = 4 + 4 + 2;
        else if (atyp === 0x04) needed = 4 + 16 + 2;
        else if (atyp === 0x03) {
          if (buf.length < 5) return;
          needed = 4 + 1 + buf[4] + 2;
        } else {
          clearTimeout(timer);
          return fail(new Error(`SOCKS5 unknown ATYP=${atyp}`));
        }
        if (buf.length < needed) return;
        clearTimeout(timer);
        sock.removeListener('data', onData);
        const leftover = buf.slice(needed);
        if (leftover.length > 0) sock.unshift(leftover);
        done = true;
        sock.removeAllListeners('close');
        sock.removeAllListeners('error');
        resolve(sock);
      }
    };
    sock.on('data', onData);
  });
}

function httpsRequestOverOptionalSocket(targetUrl, init, rawSocket, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const bodyStr = init?.body != null ? String(init.body) : '';
    const bodyBuf = bodyStr ? Buffer.from(bodyStr, 'utf8') : null;
    const headers = {
      Host: targetUrl.hostname,
      Connection: 'close',
      ...(init?.headers || {}),
    };
    if (bodyBuf && !headers['Content-Length'] && !headers['content-length']) {
      headers['Content-Length'] = String(bodyBuf.length);
    }
    const reqOpts = {
      hostname: targetUrl.hostname,
      port: Number(targetUrl.port) || 443,
      path: `${targetUrl.pathname}${targetUrl.search}`,
      method: init?.method || 'GET',
      headers,
      timeout: timeoutMs,
      family: 4,
    };
    if (rawSocket) {
      reqOpts.createConnection = () =>
        tls.connect({
          socket: rawSocket,
          servername: targetUrl.hostname,
          ALPNProtocols: ['http/1.1'],
        });
    }
    const req = https.request(reqOpts, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const status = res.statusCode || 500;
        resolve({
          ok: status >= 200 && status < 300,
          status,
          text: async () => text,
          json: async () => (text ? JSON.parse(text) : {}),
        });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error(`HTTPS request timeout (${targetUrl.hostname})`));
    });
    req.on('error', (err) => {
      if (rawSocket) rawSocket.destroy();
      reject(err);
    });
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

async function notionFetch(urlStr, init = {}) {
  const targetUrl = new URL(urlStr);
  const targetHost = targetUrl.hostname;
  const targetPort = Number(targetUrl.port) || 443;
  const proxies = getNotionProxyCandidates();
  const errors = [];

  for (const p of proxies) {
    const modes = p.scheme.startsWith('socks') ? ['socks5', 'http'] : ['http', 'socks5'];
    for (const mode of modes) {
      try {
        const sock =
          mode === 'http'
            ? await openHttpConnectTunnel(p.host, p.port, targetHost, targetPort, 5000)
            : await openSocks5Tunnel(p.host, p.port, targetHost, targetPort, 5000);
        return await httpsRequestOverOptionalSocket(targetUrl, init, sock, 15000);
      } catch (err) {
        errors.push(`${mode}@${p.host}:${p.port} -> ${err?.code || err?.message || String(err)}`);
      }
    }
  }

  try {
    return await httpsRequestOverOptionalSocket(targetUrl, init, null, 10000);
  } catch (err) {
    errors.push(`direct-ipv4 -> ${err?.code || err?.message || String(err)}`);
    throw new Error(`Notion API 网络连接失败（${errors.slice(0, 3).join('；')}）`);
  }
}

function extractNotionPageId(rawInput) {
  const cleaned = String(rawInput || '').trim();
  // 匹配标准 UUID 或 URL 尾部的 32 位十六进制 ID
  const uuidMatch = cleaned.match(
    /([0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12})/
  );
  if (!uuidMatch) return null;
  return uuidMatch[1].replace(/-/g, '').toLowerCase();
}

const NOTION_CONFIG_FILE = path.join(STORAGE_DIR, 'notion_config.json');
const DEFAULT_NOTION_HUB_URL = '';
const DEFAULT_NOTION_DB_URL = '';

function maskSecretToken(tok) {
  const s = String(tok || '').trim();
  if (!s) return '';
  if (s.length <= 10) return `${s.slice(0, 3)}***`;
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

function loadSavedNotionConfig() {
  try {
    if (fs.existsSync(NOTION_CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(NOTION_CONFIG_FILE, 'utf-8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

function saveNotionConfigToDisk(next) {
  const tmpPath = `${NOTION_CONFIG_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmpPath, NOTION_CONFIG_FILE);
  try {
    fs.chmodSync(NOTION_CONFIG_FILE, 0o600);
  } catch {
    // ignore on platforms without chmod
  }
}

function resolveNotionConfig(body = {}) {
  const disk = loadSavedNotionConfig();
  const token = String(body.notionToken || '').trim() || String(disk.notionToken || '').trim() || String(process.env.NOTION_TOKEN || '').trim();
  const hubUrl =
    String(body.notionPageUrl || '').trim() ||
    String(disk.notionPageUrl || '').trim() ||
    String(process.env.NOTION_HUB_PAGE_URL || '').trim() ||
    DEFAULT_NOTION_HUB_URL;
  const dbUrl =
    String(body.notionDatabaseUrl || '').trim() ||
    String(disk.notionDatabaseUrl || '').trim() ||
    String(process.env.NOTION_NOTES_DB_URL || '').trim() ||
    DEFAULT_NOTION_DB_URL;
  return {
    notionToken: token,
    notionPageUrl: hubUrl,
    notionDatabaseUrl: dbUrl,
    updatedAt: disk.updatedAt || null,
  };
}

function extractNotionTitleFromPage(pageObj) {
  const props = pageObj?.properties || {};
  for (const val of Object.values(props)) {
    if (val?.type === 'title' && Array.isArray(val.title)) {
      const text = val.title.map((t) => t?.plain_text || '').join('').trim();
      if (text) return text;
    }
  }
  return '未命名 Notion 页面';
}

function mapCivilNoteScenes(category = '') {
  const c = String(category);
  if (c.includes('合同') || c.includes('非诉') || c.includes('起草')) return [{ name: '合同排雷' }];
  if (c.includes('诉讼') || c.includes('抗辩') || c.includes('案件')) return [{ name: '诉讼攻防' }, { name: '庭审代理词' }];
  if (c.includes('赔偿') || c.includes('利息')) return [{ name: '判赔测算' }];
  return [{ name: '诉讼攻防' }, { name: '文章/直播素材' }];
}

app.get('/api/notion/config', (_req, res) => {
  const resolved = resolveNotionConfig({});
  res.json({
    ok: true,
    hasToken: Boolean(resolved.notionToken),
    maskedToken: maskSecretToken(resolved.notionToken),
    notionPageUrl: resolved.notionPageUrl,
    notionDatabaseUrl: resolved.notionDatabaseUrl,
    updatedAt: resolved.updatedAt,
  });
});

app.post('/api/notion/config', (req, res) => {
  try {
    const prev = loadSavedNotionConfig();
    const { notionToken, notionPageUrl, notionDatabaseUrl, clearToken } = req.body || {};
    const nextToken = clearToken
      ? ''
      : String(notionToken || '').trim() || String(prev.notionToken || '').trim();
    const next = {
      notionToken: nextToken,
      notionPageUrl: String(notionPageUrl || '').trim() || prev.notionPageUrl || DEFAULT_NOTION_HUB_URL,
      notionDatabaseUrl:
        String(notionDatabaseUrl || '').trim() || prev.notionDatabaseUrl || DEFAULT_NOTION_DB_URL,
      updatedAt: Date.now(),
    };
    saveNotionConfigToDisk(next);
    return res.json({
      ok: true,
      hasToken: Boolean(next.notionToken),
      maskedToken: maskSecretToken(next.notionToken),
      notionPageUrl: next.notionPageUrl,
      notionDatabaseUrl: next.notionDatabaseUrl,
      updatedAt: next.updatedAt,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/notion/search', async (req, res) => {
  try {
    const resolved = resolveNotionConfig(req.body || {});
    if (!resolved.notionToken) {
      return res.status(400).json({
        ok: false,
        error: '尚未配置 Notion Integration Token，请先在「同步备份 → Notion 联动」填入并保存至总控服务端。',
      });
    }
    const query = String(req.body?.query || '').trim();
    const searchRes = await notionFetch('https://api.notion.com/v1/search', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resolved.notionToken}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...(query ? { query } : {}),
        filter: { value: 'page', property: 'object' },
        sort: { direction: 'descending', timestamp: 'last_edited_time' },
        page_size: 12,
      }),
    });
    const data = await searchRes.json();
    if (!searchRes.ok) {
      return res.status(searchRes.status).json({
        ok: false,
        error: data?.message || 'Notion 页面搜索失败，请确认 Integration Token 有效且已授权给办案空间。',
      });
    }
    const results = (data.results || []).map((p) => ({
      id: p.id,
      title: extractNotionTitleFromPage(p),
      url: p.url,
      lastEdited: p.last_edited_time || '',
    }));
    return res.json({ ok: true, results });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/notion/push-cart', async (req, res) => {
  try {
    const {
      targetMode = 'database',
      targetPageId,
      targetPageUrl,
      caseTitle,
      compiledText,
      items = [],
      originUrl,
    } = req.body || {};
    const resolved = resolveNotionConfig(req.body || {});
    if (!resolved.notionToken) {
      return res.status(400).json({
        ok: false,
        error: '尚未配置 Notion Integration Token，请先在「同步备份 → Notion 联动」填入并保存至总控服务端。',
      });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ ok: false, error: '引文篮为空，无可推送法条' });
    }

    const notionHeaders = {
      Authorization: `Bearer ${resolved.notionToken}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    };
    const nowStr = new Date().toLocaleString('zh-CN');
    const isoDate = new Date().toISOString().slice(0, 10);
    const titleStr =
      String(caseTitle || '').trim() ||
      `民法典办案引文篮（${items.map((x) => x.shortLabel).slice(0, 3).join('、')}等${items.length}条）`;

    const blocks = [
      {
        object: 'block',
        type: 'callout',
        callout: {
          icon: { type: 'emoji', emoji: '⚖️' },
          color: 'amber_background',
          rich_text: [
            {
              type: 'text',
              text: {
                content: `【${titleStr}】｜ 来自民法典实务研习手册引文篮（共 ${items.length} 条法源 · ${nowStr}）`.slice(0, 1950),
              },
            },
          ],
        },
      },
    ];

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      blocks.push({
        object: 'block',
        type: 'heading_3',
        heading_3: {
          rich_text: [
            {
              type: 'text',
              text: { content: `${i + 1}. ${it.formalRef || it.shortLabel}`.slice(0, 1900) },
            },
          ],
        },
      });
      blocks.push({
        object: 'block',
        type: 'quote',
        quote: {
          rich_text: [
            {
              type: 'text',
              text: { content: String(it.fullCitation || '').slice(0, 1950) },
            },
          ],
        },
      });
    }

    if (compiledText) {
      blocks.push({
        object: 'block',
        type: 'toggle',
        toggle: {
          rich_text: [{ type: 'text', text: { content: '📋 完整组合引文（展开一键复制到 Word 文书）' } }],
          children: [
            {
              object: 'block',
              type: 'paragraph',
              paragraph: {
                rich_text: [{ type: 'text', text: { content: String(compiledText).slice(0, 1950) } }],
              },
            },
          ],
        },
      });
    }

    if (targetMode === 'append_page') {
      const pageId = extractNotionPageId(targetPageId || targetPageUrl || resolved.notionPageUrl);
      if (!pageId) {
        return res.status(400).json({ ok: false, error: '未能解析目标 Notion 案件页面 ID' });
      }
      for (let offset = 0; offset < blocks.length; offset += 95) {
        const patchRes = await notionFetch(`https://api.notion.com/v1/blocks/${pageId}/children`, {
          method: 'PATCH',
          headers: notionHeaders,
          body: JSON.stringify({ children: blocks.slice(offset, offset + 95) }),
        });
        const patchData = await patchRes.json();
        if (!patchRes.ok) {
          return res.status(patchRes.status).json({
            ok: false,
            error:
              patchData?.message ||
              '追加写入失败（请确认目标页面或其父级「办案空间」已通过右上角 ··· → Connections 授权该 Integration）',
          });
        }
      }
      return res.json({
        ok: true,
        notionUrl: targetPageUrl || `https://www.notion.so/${pageId}`,
      });
    }

    const dbId = extractNotionPageId(resolved.notionDatabaseUrl);
    if (!dbId) {
      return res.status(400).json({ ok: false, error: '未能解析目标 Notion 数据库 ID' });
    }
    const articleNums = items.map((x) => x.shortLabel).join('、').slice(0, 180);
    const summaryText = `共 ${items.length} 条法源组合：${items
      .map((x) => `${x.shortLabel}${x.summaryHint ? `(${x.summaryHint})` : ''}`)
      .join('；')}`.slice(0, 1900);

    const createRes = await notionFetch('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: notionHeaders,
      body: JSON.stringify({
        parent: { database_id: dbId },
        icon: { type: 'emoji', emoji: '💼' },
        properties: {
          标题: { title: [{ type: 'text', text: { content: titleStr.slice(0, 200) } }] },
          所属法典: { select: { name: '民法典' } },
          条文编号: { rich_text: [{ type: 'text', text: { content: articleNums } }] },
          记录类型: { select: { name: '引文篮案卷包' } },
          办案场景: { multi_select: [{ name: '诉讼攻防' }, { name: '庭审代理词' }] },
          实务摘要: { rich_text: [{ type: 'text', text: { content: summaryText } }] },
          同步时间: { date: { start: isoDate } },
          ...(originUrl && /^https?:\/\//i.test(originUrl) ? { 原文直达: { url: originUrl } } : {}),
        },
        children: blocks.slice(0, 95),
      }),
    });
    const createdData = await createRes.json();
    if (!createRes.ok) {
      return res.status(createRes.status).json({
        ok: false,
        error:
          createdData?.message ||
          '写入 Notion 笔记库失败（请确认已在「法律实务研习中心」页面右上角 ··· → Connections 中添加你的 Integration）',
      });
    }
    return res.json({
      ok: true,
      pageId: createdData.id,
      notionUrl: createdData.url,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/backup/notion', async (req, res) => {
  try {
    const {
      syncMode = 'snapshot_page',
      summaryStats,
      focusItems,
      notes = [],
      highlights = [],
      originUrl,
    } = req.body || {};
    const resolved = resolveNotionConfig(req.body || {});
    if (!resolved.notionToken) {
      return res.status(400).json({
        ok: false,
        error: '请填写 Notion Integration Token（可点「保存至总控服务端」，以后手机电脑免填复用）',
      });
    }

    const notionHeaders = {
      Authorization: `Bearer ${resolved.notionToken}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    };
    const nowStr = new Date().toLocaleString('zh-CN');
    const isoDate = new Date().toISOString().slice(0, 10);

    // 模式 A：结构化逐条写入「律师研习笔记与办案摘录库」Database
    if (syncMode === 'database_rows') {
      const dbId = extractNotionPageId(resolved.notionDatabaseUrl);
      if (!dbId) {
        return res.status(400).json({ ok: false, error: '未能解析 Notion 数据库链接中的 32 位 ID' });
      }
      const rowsToWrite = [];
      for (const n of (notes || []).slice(0, 20)) {
        rowsToWrite.push({
          icon: '📝',
          title: `《民法典》第${n.articleNo}条 · ${n.title || n.category || '实务札记'}`,
          law: '民法典',
          articleRef: `第${n.articleNo}条 ${n.articleTitle || ''}`.trim(),
          recordType: '实务笔记',
          scenes: mapCivilNoteScenes(n.category),
          summary: String(n.content || '').slice(0, 1800),
          body: String(n.content || ''),
          sourceUrl: n.sourceUrl || originUrl || '',
        });
      }
      for (const h of (highlights || []).slice(0, 15)) {
        rowsToWrite.push({
          icon: '🖍️',
          title: `【荧光划线】${h.targetLabel || `《民法典》第${h.articleNo || ''}条`}`,
          law: h.companionDocId ? '配套司解与单行法' : '民法典',
          articleRef: h.targetLabel || `第${h.articleNo || ''}条`,
          recordType: '荧光划线',
          scenes: [{ name: '文章/直播素材' }, { name: '诉讼攻防' }],
          summary: `${h.text || ''}${h.note ? `\n批注：${h.note}` : ''}`.slice(0, 1800),
          body: `摘录原文：${h.text || ''}${h.note ? `\n\n律师批注：${h.note}` : ''}`,
          sourceUrl: originUrl || '',
        });
      }
      if (rowsToWrite.length === 0) {
        rowsToWrite.push({
          icon: '📊',
          title: `《民法典》学习进度快照（${isoDate}）`,
          law: '民法典',
          articleRef: `已学 ${summaryStats?.touched || 0}/1260 条`,
          recordType: '全量云备份',
          scenes: [{ name: '诉讼攻防' }],
          summary: `已研习覆盖 ${summaryStats?.touched || 0}/1260 条 ｜ 已贯通 ${summaryStats?.mastered || 0} 条 ｜ ⭐ 办案重点 ${summaryStats?.focus || 0} 条`,
          body: `暂无自定义笔记与划线；当前进度已同步至 Notion 数据库。`,
          sourceUrl: originUrl || '',
        });
      }

      let createdCount = 0;
      let lastUrl = `https://www.notion.so/${dbId}`;
      for (const row of rowsToWrite) {
        const r = await notionFetch('https://api.notion.com/v1/pages', {
          method: 'POST',
          headers: notionHeaders,
          body: JSON.stringify({
            parent: { database_id: dbId },
            icon: { type: 'emoji', emoji: row.icon },
            properties: {
              标题: { title: [{ type: 'text', text: { content: row.title.slice(0, 200) } }] },
              所属法典: { select: { name: row.law } },
              条文编号: { rich_text: [{ type: 'text', text: { content: row.articleRef.slice(0, 180) } }] },
              记录类型: { select: { name: row.recordType } },
              办案场景: { multi_select: row.scenes },
              实务摘要: { rich_text: [{ type: 'text', text: { content: row.summary } }] },
              同步时间: { date: { start: isoDate } },
              ...(row.sourceUrl && /^https?:\/\//i.test(row.sourceUrl) ? { 原文直达: { url: row.sourceUrl } } : {}),
            },
            children: [
              {
                object: 'block',
                type: 'paragraph',
                paragraph: {
                  rich_text: [{ type: 'text', text: { content: row.body.slice(0, 1950) } }],
                },
              },
            ],
          }),
        });
        const d = await r.json();
        if (!r.ok) {
          return res.status(r.status).json({
            ok: false,
            error:
              d?.message ||
              '写入 Notion 数据库失败（请确认已在「法律实务研习中心」页面右上角 ··· → Connections 中添加你的 Integration）',
          });
        }
        createdCount += 1;
        if (d.url) lastUrl = d.url;
      }

      return res.json({
        ok: true,
        createdCount,
        notionUrl: `https://www.notion.so/${dbId}`,
        lastItemUrl: lastUrl,
      });
    }

    // 模式 B：生成完整归档快照子页（含重点标星 + 荧光划线 + 实务笔记）
    const parentPageId = extractNotionPageId(resolved.notionPageUrl);
    if (!parentPageId) {
      return res.status(400).json({
        ok: false,
        error: '未能从输入的链接中解析出 32 位 Notion Page ID，请粘贴完整的 Notion 页面链接',
      });
    }

    const blocks = [
      {
        object: 'block',
        type: 'callout',
        callout: {
          icon: { type: 'emoji', emoji: '⚖️' },
          rich_text: [
            {
              type: 'text',
              text: {
                content: `备份时间：${nowStr} ｜ 已研习覆盖：${summaryStats?.touched || 0}/1260 条 ｜ 已贯通：${
                  summaryStats?.mastered || 0
                } 条 ｜ ⭐ 办案重点：${summaryStats?.focus || 0} 条 ｜ 🖍️ 荧光划线：${
                  (highlights || []).length
                } 条 ｜ 📝 实务札记：${(notes || []).length} 篇`,
              },
            },
          ],
        },
      },
      {
        object: 'block',
        type: 'heading_2',
        heading_2: {
          rich_text: [{ type: 'text', text: { content: '一、 重点标星与已贯通条文清单' } }],
        },
      },
    ];

    if (Array.isArray(focusItems) && focusItems.length > 0) {
      for (const item of focusItems.slice(0, 40)) {
        blocks.push({
          object: 'block',
          type: 'bulleted_list_item',
          bulleted_list_item: {
            rich_text: [
              {
                type: 'text',
                text: {
                  content: `${item.badge} 第${item.articleNo}条【${item.summaryTitle}】（${item.bookTitle}）`,
                },
              },
            ],
          },
        });
      }
    } else {
      blocks.push({
        object: 'block',
        type: 'paragraph',
        paragraph: {
          rich_text: [{ type: 'text', text: { content: '暂无重点标星记录。' } }],
        },
      });
    }

    blocks.push({
      object: 'block',
      type: 'heading_2',
      heading_2: {
        rich_text: [{ type: 'text', text: { content: '二、 荧光重点划线摘录' } }],
      },
    });
    if (Array.isArray(highlights) && highlights.length > 0) {
      for (const h of highlights.slice(0, 40)) {
        blocks.push({
          object: 'block',
          type: 'quote',
          quote: {
            rich_text: [
              {
                type: 'text',
                text: {
                  content: `【${h.targetLabel || `第${h.articleNo || ''}条`}】${h.text || ''}${
                    h.note ? `\n💡 批注：${h.note}` : ''
                  }`.slice(0, 1950),
                },
              },
            ],
          },
        });
      }
    } else {
      blocks.push({
        object: 'block',
        type: 'paragraph',
        paragraph: {
          rich_text: [{ type: 'text', text: { content: '暂无荧光划线摘录。' } }],
        },
      });
    }

    blocks.push({
      object: 'block',
      type: 'heading_2',
      heading_2: {
        rich_text: [{ type: 'text', text: { content: '三、 诉讼与非诉实务双链笔记归档' } }],
      },
    });

    for (const n of notes || []) {
      blocks.push({
        object: 'block',
        type: 'heading_3',
        heading_3: {
          rich_text: [
            {
              type: 'text',
              text: {
                content: `第${n.articleNo}条【${n.articleTitle || ''}】 · ${
                  n.title || n.category
                } [${n.category}]`.slice(0, 1900),
              },
            },
          ],
        },
      });
      blocks.push({
        object: 'block',
        type: 'paragraph',
        paragraph: {
          rich_text: [
            {
              type: 'text',
              text: { content: String(n.content || '').slice(0, 1950) },
            },
          ],
        },
      });
      if (n.sourceUrl) {
        blocks.push({
          object: 'block',
          type: 'paragraph',
          paragraph: {
            rich_text: [
              {
                type: 'text',
                text: {
                  content: `🔗 外部参考核验源：${n.sourceUrl}`,
                  link: /^https?:\/\//i.test(n.sourceUrl) ? { url: n.sourceUrl } : null,
                },
              },
            ],
          },
        });
      }
    }

    const firstChunk = blocks.slice(0, 95);
    const createRes = await notionFetch('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: notionHeaders,
      body: JSON.stringify({
        parent: { page_id: parentPageId },
        icon: { type: 'emoji', emoji: '📕' },
        properties: {
          title: {
            title: [
              {
                type: 'text',
                text: { content: `《民法典》实务研习手册云备份（${nowStr}）` },
              },
            ],
          },
        },
        children: firstChunk,
      }),
    });

    const createdData = await createRes.json();
    if (!createRes.ok) {
      return res.status(createRes.status).json({
        ok: false,
        error:
          createdData?.message ||
          'Notion API 返回错误（请确认已在目标 Notion 页面右上角 ··· → Connections 中添加你的 Integration）',
      });
    }

    for (let offset = 95; offset < blocks.length; offset += 95) {
      await notionFetch(`https://api.notion.com/v1/blocks/${createdData.id}/children`, {
        method: 'PATCH',
        headers: notionHeaders,
        body: JSON.stringify({ children: blocks.slice(offset, offset + 95) }),
      });
    }

    return res.json({
      ok: true,
      pageId: createdData.id,
      notionUrl: createdData.url,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post('/api/backup/webdav', async (req, res) => {
  try {
    const { action, webdavUrl, username, password, snapshotJson, markdownText } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({
        ok: false,
        error: '请填写完整的 WebDAV 地址、账号与应用密码（如坚果云/绿联NAS/Alist）',
      });
    }

    const base = resolveWebdavBase(webdavUrl, process.env.WEBDAV_URL, process.env.WEBDAV_ALLOWLIST);
    if (!base) {
      return res.status(400).json({ ok: false, error: '该 WebDAV 地址不在总控服务允许的备份目标内' });
    }
    const folderUrl = `${base}/CivilCodeHandbook`;
    const authHeader =
      'Basic ' + Buffer.from(`${username}:${password}`, 'utf-8').toString('base64');

    if (action === 'pull') {
      const getRes = await fetch(`${folderUrl}/civil_code_sync_latest.json`, {
        method: 'GET',
        redirect: 'error',
        headers: { Authorization: authHeader },
      });
      if (!getRes.ok) {
        return res.status(getRes.status).json({
          ok: false,
          error:
            getRes.status === 404
              ? '网盘中尚未找到备份文件 civil_code_sync_latest.json，请先执行一次推送备份'
              : `WebDAV 读取失败 (HTTP ${getRes.status})`,
        });
      }
      const snapshot = await getRes.json();
      return res.json({ ok: true, snapshot });
    }

    // 确保网盘目录存在 (MKCOL)
    await fetch(folderUrl, {
      method: 'MKCOL',
      redirect: 'error',
      headers: { Authorization: authHeader },
    }).catch(() => null);

    // 1. 上传最新全量同步快照 JSON
    const putJsonRes = await fetch(`${folderUrl}/civil_code_sync_latest.json`, {
      method: 'PUT',
      redirect: 'error',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: snapshotJson,
    });

    if (!putJsonRes.ok && putJsonRes.status !== 201 && putJsonRes.status !== 204) {
      return res.status(putJsonRes.status).json({
        ok: false,
        error: `WebDAV 写入失败 (HTTP ${putJsonRes.status})，请检查 WebDAV 地址与应用专用密码`,
      });
    }

    // 2. 上传可读性强的 Markdown 实务笔记汇编（手机网盘 App 点开即可直接阅读）
    if (markdownText) {
      await fetch(
        `${folderUrl}/${encodeURIComponent('民法典实务研习笔记汇编_最新.md')}`,
        {
          method: 'PUT',
          redirect: 'error',
          headers: {
            Authorization: authHeader,
            'Content-Type': 'text/markdown; charset=utf-8',
          },
          body: markdownText,
        }
      );
    }

    // 3. 留存按日期命名的历史归档副本
    const dateTag = localDateKey();
    await fetch(`${folderUrl}/backup_${dateTag}.json`, {
      method: 'PUT',
      redirect: 'error',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: snapshotJson,
    }).catch(() => null);

    return res.json({
      ok: true,
      folderUrl,
      files: ['civil_code_sync_latest.json', '民法典实务研习笔记汇编_最新.md', `backup_${dateTag}.json`],
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.get('/api/backup/cloud-dirs', (_req, res) => {
  const home = os.homedir();
  const candidates = [
    {
      label: 'Apple iCloud Drive（Mac 与 iPhone 自动同步）',
      path: path.join(home, 'Library/Mobile Documents/com~apple~CloudDocs/民法典实务研习备份'),
      parentCheck: path.join(home, 'Library/Mobile Documents/com~apple~CloudDocs'),
    },
    {
      label: '总控允许的备份目录',
      path: BACKUP_ROOT,
      parentCheck: BACKUP_ROOT,
    },
  ];

  // 扫描 ~/Library/CloudStorage 下挂载的第三方网盘（OneDrive / Google Drive / 百度网盘 / 阿里云盘 / 坚果云 / 飞书云盘）
  const cloudStorageRoot = path.join(home, 'Library/CloudStorage');
  if (fs.existsSync(cloudStorageRoot)) {
    try {
      for (const entry of fs.readdirSync(cloudStorageRoot)) {
        if (entry.startsWith('.') || entry.includes('iCloudDrive (')) continue;
        const full = path.join(cloudStorageRoot, entry);
        if (fs.statSync(full).isDirectory()) {
          candidates.unshift({
            label: `已挂载云盘：${entry}`,
            path: path.join(full, '民法典实务研习备份'),
            parentCheck: full,
          });
        }
      }
    } catch {
      // ignore
    }
  }

  const available = candidates.filter((c) =>
    c.path === BACKUP_ROOT || (isInsideDirectory(BACKUP_ROOT, c.path) && fs.existsSync(c.parentCheck))
  );
  res.json({ ok: true, dirs: available });
});

app.post('/api/backup/local-dir', (req, res) => {
  try {
    const { targetDir, snapshotJson, markdownText, csvText } = req.body || {};
    const resolved = resolveBackupDirectory(BACKUP_ROOT, targetDir);
    if (!resolved) {
      return res.status(400).json({ ok: false, error: '备份目录必须位于总控服务允许的目录内' });
    }

    const mdFile = path.join(resolved, '《民法典》诉讼与非诉实务笔记汇编.md');
    const csvFile = path.join(resolved, 'Notion数据库导入表_民法典实务笔记.csv');
    const jsonFile = path.join(resolved, 'civil_code_sync_latest.json');

    if (markdownText) writeBackupFile(mdFile, markdownText);
    if (csvText) writeBackupFile(csvFile, '\uFEFF' + csvText);
    if (snapshotJson) writeBackupFile(jsonFile, snapshotJson);

    return res.json({
      ok: true,
      savedDir: resolved,
      files: [mdFile, csvFile, jsonFile],
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

// ================== 总控服务端统一托管在线第三方 AI API 与流式问答网关 ==================

function maskKey(k) {
  return k ? '****' : '';
}

function explicitAiKey(key) {
  return typeof key === 'string' && !key.includes('****') ? key.trim() : '';
}

function getEffectiveHubAiConfig() {
  const saved = getSystemSetting('ai_config') || {};
  const envProvider = process.env.AI_PROVIDER || 'deepseek';
  const envBase = process.env.AI_BASE_URL || (envProvider === 'ollama' ? DEFAULT_OLLAMA_URL : 'https://api.deepseek.com/v1');
  const baseUrl = saved.baseUrl || envBase;
  return {
    provider: saved.provider || envProvider,
    baseUrl,
    apiKey: saved.apiKey || (normalizeHttpBase(baseUrl) === normalizeHttpBase(envBase) ? process.env.AI_API_KEY || '' : ''),
    model: saved.model || process.env.AI_MODEL || 'deepseek-chat',
  };
}

app.get('/api/ai/providers', async (_req, res) => {
  const hubCfg = getEffectiveHubAiConfig();
  let ollamaOnline = false;
  let ollamaModels = [];
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', {
      signal: AbortSignal.timeout(1500),
    });
    if (r.ok) {
      const data = await r.json();
      const rawModels = (data?.models || []).map((m) => m.name).filter(Boolean);
      ollamaModels = rawModels.filter((n) => !/embed|ocr/i.test(n));
      ollamaOnline = true;
    }
  } catch {
    // ignore
  }
  return res.json({
    ok: true,
    hubAiConfig: {
      provider: hubCfg.provider,
      baseUrl: hubCfg.baseUrl,
      model: hubCfg.model,
      hasServerKey: Boolean(hubCfg.apiKey),
      maskedKey: maskKey(hubCfg.apiKey),
    },
    ollamaOnline,
    ollamaModels,
  });
});

app.post('/api/ai/config', (req, res) => {
  const { provider, baseUrl, apiKey, model } = req.body || {};
  const effective = getEffectiveHubAiConfig();
  const existing = getSystemSetting('ai_config') || {};
  const nextBase = normalizeHttpBase(baseUrl ?? effective.baseUrl);
  if (!nextBase) return res.status(400).json({ ok: false, error: '请输入有效的 AI 服务地址' });
  const next = {
    provider: provider || effective.provider,
    baseUrl: nextBase,
    apiKey: explicitAiKey(apiKey) || (nextBase === normalizeHttpBase(effective.baseUrl) ? existing.apiKey || '' : ''),
    model: (model ?? effective.model).trim(),
  };
  saveSystemSetting('ai_config', next);
  const configured = getEffectiveHubAiConfig();
  return res.json({
    ok: true,
    hubAiConfig: {
      provider: next.provider,
      baseUrl: next.baseUrl,
      model: next.model,
      hasServerKey: Boolean(configured.apiKey),
      maskedKey: maskKey(configured.apiKey),
    },
  });
});

function resolveAiUpstream(baseUrl, provider) {
  const base = normalizeHttpBase(baseUrl);
  if (!base) return null;
  const url = new URL(base);
  if (provider === 'ollama') {
    return { endpoint: `${base.replace(/\/v1$/, '')}/api/chat`, protocol: 'ollama' };
  }
  if (provider === 'anthropic' || url.hostname === 'api.anthropic.com') {
    const endpoint = base.endsWith('/messages') ? base
      : base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`;
    return { endpoint, protocol: 'anthropic' };
  }
  const openAiBase = provider === 'gemini' && url.hostname === 'generativelanguage.googleapis.com' &&
    !url.pathname.includes('/openai') ? `${url.origin}/v1beta/openai` : base;
  return {
    endpoint: openAiBase.endsWith('/chat/completions') ? openAiBase : `${openAiBase}/chat/completions`,
    protocol: 'openai',
  };
}

app.post('/api/ai/chat', async (req, res) => {
  const hubCfg = getEffectiveHubAiConfig();
  const {
    provider = hubCfg.provider || 'deepseek',
    baseUrl = '',
    apiKey = '',
    model = '',
    messages = [],
    enableThinking = false,
  } = req.body || {};

  const target = resolveAiUpstream(baseUrl || hubCfg.baseUrl, provider);
  if (!target) return res.status(400).json({ ok: false, error: '请输入有效的 AI 服务地址' });
  const { endpoint, protocol } = target;
  const configured = resolveAiUpstream(hubCfg.baseUrl, hubCfg.provider);
  const isConfiguredUpstream = endpoint === configured?.endpoint;
  const requestKey = explicitAiKey(apiKey);
  const effectiveModel = (model || hubCfg.model || 'deepseek-chat').trim();
  const effectiveKey = requestKey || (isConfiguredUpstream ? hubCfg.apiKey : '');

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const upstreamAbort = new AbortController();
  res.on('close', () => {
    upstreamAbort.abort();
  });

  const sendEvent = (obj) => {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify(obj)}\n\n`);
    }
  };

  try {
    if (protocol === 'ollama') {
      const upstream = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', ...(effectiveKey ? { Authorization: `Bearer ${effectiveKey}` } : {}) },
        body: JSON.stringify({
          model: model || 'qwen3.5:latest',
          messages,
          stream: true,
          think: Boolean(enableThinking),
          options: { temperature: 0.3 },
        }),
        signal: upstreamAbort.signal,
      });

      if (!upstream.ok || !upstream.body) {
        const errText = await upstream.text().catch(() => '');
        sendEvent({ error: `本地 Ollama 调用失败 (${upstream.status}): ${errText.slice(0, 200)}` });
        res.end();
        return;
      }

      const decoder = new TextDecoder();
      let buf = '';
      for await (const chunk of upstream.body) {
        buf += decoder.decode(chunk, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const parsed = JSON.parse(line);
            const delta = parsed?.message?.content || '';
            const thinkingDelta = parsed?.message?.thinking || '';
            if (delta || thinkingDelta) {
              sendEvent({ delta, thinkingDelta });
            }
          } catch {
            // ignore partial line
          }
        }
      }
      sendEvent({ done: true });
      res.end();
      return;
    }

    // 标准在线第三方 API 流式协议（原生支持 OpenAI / Anthropic Claude / Google Gemini / OpenRouter / Grok / DeepSeek / 任意中转站）
    if (!effectiveKey && isConfiguredUpstream) {
      sendEvent({
        error: '尚未配置在线大模型 API Key！请点击右上角「设置」选择国内外平台、填入 API Key 并点击「保存至总控服务端」，保存一次后手机和电脑即可免填共享。',
      });
      res.end();
      return;
    }

    if (protocol === 'anthropic') {
      const systemText = messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n');
      const chatMessages = messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: String(m.content || ''),
        }));

      const upstream = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          ...(effectiveKey ? { 'x-api-key': effectiveKey } : {}),
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: effectiveModel,
          max_tokens: 4096,
          ...(systemText ? { system: systemText } : {}),
          messages: chatMessages,
          stream: true,
        }),
        signal: upstreamAbort.signal,
      });

      if (!upstream.ok || !upstream.body) {
        const errText = await upstream.text().catch(() => '');
        sendEvent({
          error: `Claude 接口返回错误 (${upstream.status}): ${errText.slice(0, 260)}`,
        });
        res.end();
        return;
      }

      const decoder = new TextDecoder();
      let buf = '';
      for await (const chunk of upstream.body) {
        buf += decoder.decode(chunk, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload);
            if (parsed?.type === 'error') {
              sendEvent({ error: parsed?.error?.message || 'Anthropic stream error' });
              continue;
            }
            if (parsed?.type === 'content_block_delta') {
              const d = parsed.delta || {};
              if (d.type === 'text_delta' && d.text) {
                sendEvent({ delta: d.text, thinkingDelta: '' });
              } else if (d.type === 'thinking_delta' && d.thinking) {
                sendEvent({ delta: '', thinkingDelta: d.thinking });
              }
            }
          } catch {
            // ignore
          }
        }
      }
      sendEvent({ done: true });
      res.end();
      return;
    }

    // OpenAI o1 / o3 / o4 / gpt-5 等推理模型不支持自定义 temperature 参数，自动豁免防止 HTTP 400
    const isReasoningNoTemp = /^(o1|o3|o4|gpt-5)/i.test(effectiveModel);
    const reqBody = {
      model: effectiveModel,
      messages,
      stream: true,
      ...(isReasoningNoTemp ? {} : { temperature: 0.3 }),
    };

    const extraHeaders = new URL(endpoint).hostname === 'openrouter.ai'
      ? { 'X-Title': 'CivilCodePracticalHandbook' }
      : {};

    const upstream = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        ...(effectiveKey ? { Authorization: `Bearer ${effectiveKey}` } : {}),
        'Content-Type': 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify(reqBody),
      signal: upstreamAbort.signal,
    });

    if (!upstream.ok || !upstream.body) {
      const errText = await upstream.text().catch(() => '');
      sendEvent({ error: `云端模型接口返回错误 (${upstream.status}): ${errText.slice(0, 240)}` });
      res.end();
      return;
    }

    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of upstream.body) {
      buf += decoder.decode(chunk, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload);
          const choice = parsed?.choices?.[0]?.delta;
          const delta = choice?.content || '';
          const thinkingDelta = choice?.reasoning_content || '';
          if (delta || thinkingDelta) {
            sendEvent({ delta, thinkingDelta });
          }
        } catch {
          // ignore
        }
      }
    }
    sendEvent({ done: true });
    res.end();
  } catch (err) {
    if (!upstreamAbort.signal.aborted) {
      sendEvent({ error: err instanceof Error ? err.message : String(err) });
    }
    res.end();
  }
});

if (fs.existsSync(DIST_DIR)) {
  app.use(
    express.static(DIST_DIR, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html') || filePath.endsWith('sw.js') || filePath.endsWith('.webmanifest')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        }
      },
    })
  );
  app.get('{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    const ext = path.extname(req.path).toLowerCase();
    const isStaticAssetPath =
      req.path.startsWith('/assets/') ||
      req.path.startsWith('/data/') ||
      (ext !== '' && ext !== '.html' && ext !== '.htm');
    const accept = String(req.headers.accept || '').toLowerCase();
    const acceptsHtml = !accept || accept.includes('text/html') || accept.includes('*/*');
    if (isStaticAssetPath || !acceptsHtml) {
      return res.status(404).type('text/plain; charset=utf-8').send('Not Found');
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  if (!HUB_ACCESS_TOKEN) console.warn('[民法典实务研习手册] 未设置 HUB_ACCESS_TOKEN，API 无需鉴权；请仅在可信局域网内使用。');
  const lanIps = getLanAddresses();
  console.log(`[民法典实务研习手册] 服务已启动:`);
  console.log(`  - 本机电脑访问: http://localhost:${PORT}`);
  for (const ip of lanIps) {
    console.log(`  - 局域网访问（普通 HTTP，无离线 PWA 缓存）: http://${ip}:${PORT}`);
  }
  console.log(`  提示：浏览器仅在 HTTPS 或 localhost 下启用离线 PWA 缓存。`);
});
