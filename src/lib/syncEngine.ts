import type {
  BackupTargetsConfig,
  CitationCartItem,
  StatuteArticle,
  SyncConfig,
  SyncSnapshot,
  UserNoteRecord,
} from '../types';
import { mergeSnapshots } from './localStore';
import {
  hubEventsUrl,
  hubFetch,
  hubUrl,
  isStaticHostingWithoutExplicitHub,
  type HubConnection,
} from './hubApi';

const BACKUP_TARGETS_KEY = 'civil_code_backup_targets_v1';
export const DEFAULT_NOTION_HUB_URL = '';
export const DEFAULT_NOTION_DB_URL = '';

export function loadBackupTargetsConfig(): BackupTargetsConfig {
  try {
    const raw = localStorage.getItem(BACKUP_TARGETS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<BackupTargetsConfig>;
      return {
        notionToken: p.notionToken || '',
        notionPageUrl: p.notionPageUrl || DEFAULT_NOTION_HUB_URL,
        notionDatabaseUrl: p.notionDatabaseUrl || DEFAULT_NOTION_DB_URL,
        lastNotionPageUrl: p.lastNotionPageUrl || '',
        webdavUrl: p.webdavUrl ?? '',
        webdavUsername: p.webdavUsername || '',
        webdavPassword: p.webdavPassword || '',
        localCloudDir: p.localCloudDir || '',
      };
    }
  } catch {
    // ignore
  }
  return {
    notionToken: '',
    notionPageUrl: DEFAULT_NOTION_HUB_URL,
    notionDatabaseUrl: DEFAULT_NOTION_DB_URL,
    lastNotionPageUrl: '',
    webdavUrl: '',
    webdavUsername: '',
    webdavPassword: '',
    localCloudDir: '',
  };
}

export function saveBackupTargetsConfig(cfg: BackupTargetsConfig): void {
  localStorage.setItem(BACKUP_TARGETS_KEY, JSON.stringify(cfg));
}

export interface ServerHealthInfo {
  ok: boolean;
  engine?: string;
  port?: number;
  lanUrls?: string[];
}

type SyncResult =
  | { merged: SyncSnapshot; ok: true; channel: string; createdGistId?: string }
  | { merged: SyncSnapshot; ok: false; channel: string; error?: string };

export async function checkServerHealth(hub: HubConnection): Promise<ServerHealthInfo | null> {
  if (isStaticHostingWithoutExplicitHub(hub)) return null;
  try {
    const res = await hubFetch(hub, '/api/health', {
      method: 'GET',
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerHealthInfo;
  } catch {
    return null;
  }
}

export async function syncWithServer(
  local: SyncSnapshot,
  config: SyncConfig,
  currentDeviceId: string
): Promise<SyncResult> {
  // 通道 1：内置 SQLite / Cloudflare D1 同步接口 (/api/sync/:syncKey)
  if (config.enableServerSync && !isStaticHostingWithoutExplicitHub(config)) {
    try {
      const scope = hubNoteScope(config);
      const noteBases = Object.fromEntries(Object.entries(local.notes).flatMap(([id, note]) => {
        const base = note.syncBase?.hub;
        return base?.scope === scope ? [[id, base.updatedAt]] : [];
      }));
      const res = await hubFetch(config, `/api/sync/${encodeURIComponent(config.syncKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Id': currentDeviceId },
        body: JSON.stringify({ snapshot: wireSnapshot(local), noteBases }),
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.ok && data.snapshot) {
          const merged = mergeHubResponse(local, data.snapshot, currentDeviceId, scope);
          return { merged, ok: true, channel: 'SQLite 实时同步服务' };
        }
      }
    } catch (err) {
      // 若配置了备选 GitHub Gist 云同步则自动降级走公网 Gist
      if (!config.gistToken) {
        return {
          merged: local,
          ok: false,
          channel: '离线本地模式',
          error: err instanceof Error ? err.message : 'Server unreachable',
        };
      }
    }
  }

  // 通道 2：零服务器公网免费同步 — GitHub Secret Gist
  if (config.gistToken.trim()) {
    return syncWithGithubGist(local, config, currentDeviceId);
  }

  return { merged: local, ok: false, channel: '本地离线存储' };
}

export async function pullFromServer(
  local: SyncSnapshot,
  config: SyncConfig,
  currentDeviceId: string
): Promise<SyncResult> {
  const channel = 'SQLite 实时同步服务';
  if (!config.enableServerSync || isStaticHostingWithoutExplicitHub(config)) {
    return { merged: local, ok: false, channel };
  }
  try {
    const response = await hubFetch(config, `/api/sync/${encodeURIComponent(config.syncKey)}`, {
      method: 'GET', cache: 'no-store', signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return { merged: local, ok: false, channel, error: `HTTP ${response.status}` };
    const data = await response.json();
    if (!data?.ok) return { merged: local, ok: false, channel };
    return { merged: mergeHubResponse(local, data.snapshot, currentDeviceId, hubNoteScope(config)), ok: true, channel };
  } catch (err) {
    return { merged: local, ok: false, channel, error: err instanceof Error ? err.message : 'Server unreachable' };
  }
}

const GIST_FILENAME = 'civil_code_handbook_sync.json';

function syncScope(syncKey: string, target: string): string {
  return JSON.stringify([syncKey, target]);
}

function hubNoteScope(config: SyncConfig): string {
  const base = hubUrl(config, '');
  const target = typeof window === 'undefined' ? base : new URL(base || '/', window.location.href).href;
  return syncScope(config.syncKey, target);
}

function mergeHubResponse(local: SyncSnapshot, remote: SyncSnapshot | null, deviceId: string, scope: string): SyncSnapshot {
  if (!remote) return local;
  const merged = mergeSyncedSnapshot(local, remote, deviceId, 'hub', scope);
  return recordNoteBases(merged, local, remote.notes || {}, 'hub', scope);
}

type SyncChannel = 'gist' | 'hub';

function mergeSyncedSnapshot(
  local: SyncSnapshot, remote: SyncSnapshot, deviceId: string, channel: SyncChannel, scope: string
): SyncSnapshot {
  return mergeSnapshots(local, remote, deviceId, (note, localNote) => {
    const base = localNote.syncBase?.[channel];
    if (base?.scope === scope) return note.updatedAt !== base.updatedAt;
    if (channel === 'hub' || base) return true;
    const watermark = localNote.syncBase ? localNote.syncBase.legacySyncedAt : local.lastSyncedAt;
    return note.updatedAt > (watermark ?? 0);
  });
}

function recordNoteBases(
  merged: SyncSnapshot, local: SyncSnapshot, syncedNotes: SyncSnapshot['notes'], channel: SyncChannel, scope: string
): SyncSnapshot {
  const notes = { ...merged.notes };
  for (const [id, synced] of Object.entries(syncedNotes)) {
    const note = notes[id];
    if (!note) continue;
    const syncBase = local.notes[id]?.syncBase;
    notes[id] = { ...note, syncBase: { ...syncBase, [channel]: { scope, updatedAt: synced.updatedAt } } };
  }
  return { ...merged, notes, lastSyncedAt: Date.now() };
}

function wireSnapshot(snapshot: SyncSnapshot): SyncSnapshot {
  const notes = Object.fromEntries(Object.entries(snapshot.notes).map(([id, note]): [string, UserNoteRecord] => {
    const { syncBase: _syncBase, ...wireNote } = note;
    return [id, wireNote];
  }));
  return { ...snapshot, notes };
}

async function syncWithGithubGist(
  local: SyncSnapshot,
  config: SyncConfig,
  currentDeviceId: string
): Promise<SyncResult> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${config.gistToken.trim()}`,
    'Content-Type': 'application/json',
  };

  try {
    let merged = local;
    let gistId = config.gistId.trim();

    if (gistId) {
      const getRes = await fetch(`https://api.github.com/gists/${gistId}`, {
        headers,
        signal: AbortSignal.timeout(10000),
      });
      if (getRes.ok) {
        const gistData = await getRes.json();
        const fileContent = gistData?.files?.[GIST_FILENAME]?.content;
        if (fileContent) {
          const remoteSnap = JSON.parse(fileContent) as SyncSnapshot;
          merged = mergeSyncedSnapshot(local, remoteSnap, currentDeviceId, 'gist', syncScope(local.syncKey, gistId));
        }
      }
    }

    // 推送合并后的快照至私密 Gist
    const payload = {
      description: `民法典实务研习手册跨端同步快照 (${config.syncKey})`,
      public: false,
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(wireSnapshot(merged), null, 2),
        },
      },
    };

    const writeUrl = gistId
      ? `https://api.github.com/gists/${gistId}`
      : 'https://api.github.com/gists';
    const writeRes = await fetch(writeUrl, {
      method: gistId ? 'PATCH' : 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });

    if (!writeRes.ok) {
      return {
        merged,
        ok: false,
        channel: 'GitHub Gist',
        error: `HTTP ${writeRes.status}`,
      };
    }

    const writeData = await writeRes.json();
    const finalId = writeData?.id || gistId;
    return {
      merged: finalId ? recordNoteBases(merged, local, merged.notes, 'gist', syncScope(local.syncKey, finalId))
        : { ...merged, lastSyncedAt: Date.now() },
      ok: true,
      channel: 'GitHub 私密云端 Gist',
      createdGistId: finalId !== gistId ? finalId : undefined,
    };
  } catch (err) {
    return {
      merged: local,
      ok: false,
      channel: 'GitHub Gist',
      error: err instanceof Error ? err.message : 'Gist sync failed',
    };
  }
}

export function subscribeLiveSyncEvents(
  config: SyncConfig,
  currentDeviceId: string,
  onRemoteUpdate: () => void
): () => void {
  if (
    !config.enableServerSync ||
    isStaticHostingWithoutExplicitHub(config) ||
    typeof EventSource === 'undefined'
  ) {
    return () => {};
  }
  const url = hubEventsUrl(
    config,
    `/api/events/${encodeURIComponent(config.syncKey)}`
  );
  const es = new EventSource(url);
  es.onmessage = (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data?.type === 'cursor_updated') {
        if (data.senderDeviceId && data.senderDeviceId === currentDeviceId) return;
        onRemoteUpdate();
      }
    } catch {
      // ignore
    }
  };
  return () => es.close();
}

/**
 * 100% 数据主权导出：生成 Obsidian 兼容的双链 Markdown 实务手册文稿
 */
export function exportObsidianMarkdown(
  snapshot: SyncSnapshot,
  articlesByNo: Map<number, StatuteArticle>
): string {
  const activeNotes = Object.values(snapshot.notes)
    .filter((n) => !n.deletedAt)
    .sort((a, b) => a.articleNo - b.articleNo || b.updatedAt - a.updatedAt);

  const activeHighlights = Object.values(snapshot.highlights || {})
    .filter((h) => !h.deletedAt)
    .sort((a, b) => a.articleNo - b.articleNo || b.updatedAt - a.updatedAt);

  const masteredCount = Object.values(snapshot.progress).filter(
    (p) => p.status === 'mastered'
  ).length;
  const focusCount = Object.values(snapshot.progress).filter(
    (p) => p.status === 'focus'
  ).length;

  const lines: string[] = [
    '---',
    `title: 《中华人民共和国民法典》个人诉讼与非诉实务研习笔记`,
    `exported_at: ${new Date().toISOString()}`,
    `sync_key: ${snapshot.syncKey}`,
    `mastered_articles: ${masteredCount}`,
    `focus_articles: ${focusCount}`,
    '---',
    '',
    '# 《中华人民共和国民法典》个人诉讼与非诉实务研习汇编',
    '',
    `> 导出时间：${new Date().toLocaleString('zh-CN')} ｜ 已融会贯通：${masteredCount} 条 ｜ 实务重点待强化：${focusCount} 条 ｜ 累计实务札记：${activeNotes.length} 篇`,
    '',
  ];

  const focusList = Object.values(snapshot.progress)
    .filter((p) => p.status === 'focus' || p.status === 'mastered')
    .sort((a, b) => a.articleNo - b.articleNo);

  if (focusList.length > 0) {
    lines.push('## 一、 重点与已掌握条文索引', '');
    for (const item of focusList) {
      const art = articlesByNo.get(item.articleNo);
      const badge = item.status === 'mastered' ? '✅ 已贯通' : '⭐ 重点办案条文';
      lines.push(
        `- ${badge} **[[第${item.articleNo}条]]** ${art ? `（${art.bookTitle} · ${art.summaryTitle}）` : ''}`
      );
    }
    lines.push('');
  }

  lines.push('## 二、 办案实务与非诉审查双链笔记', '');
  if (activeNotes.length === 0) {
    lines.push('_暂无个人实务笔记记录。_', '');
  } else {
    for (const note of activeNotes) {
      const art = articlesByNo.get(note.articleNo);
      lines.push(
        `### [[第${note.articleNo}条]] ${art?.summaryTitle || ''} — ${note.title || note.category}`
      );
      lines.push(
        `- **分类**：\`${note.category}\` ｜ **更新时间**：${new Date(note.updatedAt).toLocaleString('zh-CN')}`
      );
      if (note.linkedArticles.length > 0) {
        lines.push(
          `- **双向关联条文**：${note.linkedArticles.map((n) => `[[第${n}条]]`).join(' 、 ')}`
        );
      }
      if (note.sourceUrl) {
        lines.push(`- **外部参考核验源**：${note.sourceUrl}`);
      }
      lines.push('', note.content, '', '---', '');
    }
  }

  if (activeHighlights.length > 0) {
    lines.push('## 三、 法条原文重点荧光笔划线摘录', '');
    for (const hl of activeHighlights) {
      const art = articlesByNo.get(hl.articleNo);
      const srcLabel =
        hl.targetKind === 'companion' && hl.companionTitle
          ? hl.companionTitle
          : `[[第${hl.articleNo}条]] ${art?.summaryTitle || ''}`;
      lines.push(`- **${srcLabel}**：==${hl.quote}==`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function escapeCsvCell(val: string): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * 生成 Notion Database 一键导入专用 CSV（打开 Notion -> Import -> CSV 即可生成多维筛选数据库）
 */
export function exportNotionDatabaseCsv(
  snapshot: SyncSnapshot,
  articlesByNo: Map<number, StatuteArticle>
): string {
  const headers = [
    '笔记标题',
    '民法典条号',
    '条旨',
    '所属编章',
    '实务分类',
    '掌握状态',
    '双向关联条文',
    '外部参考链接',
    '实务笔记正文',
    '更新时间',
  ];
  const rows: string[] = [headers.map(escapeCsvCell).join(',')];

  const statusLabels: Record<string, string> = {
    unread: '未读',
    studying: '研习中',
    focus: '办案重点',
    mastered: '已融会贯通',
  };

  const activeNotes = Object.values(snapshot.notes)
    .filter((n) => !n.deletedAt)
    .sort((a, b) => a.articleNo - b.articleNo || b.updatedAt - a.updatedAt);

  const activeHighlights = Object.values(snapshot.highlights || {})
    .filter((h) => !h.deletedAt)
    .sort((a, b) => a.articleNo - b.articleNo || b.updatedAt - a.updatedAt);

  for (const note of activeNotes) {
    const art = articlesByNo.get(note.articleNo);
    const prog = snapshot.progress[note.articleNo]?.status || 'studying';
    rows.push(
      [
        note.title || `第${note.articleNo}条·${note.category}`,
        `第${note.articleNo}条`,
        art?.summaryTitle || '',
        art ? `${art.bookTitle} / ${art.chapterTitle}` : '',
        note.category,
        statusLabels[prog] || '研习中',
        note.linkedArticles.map((n) => `第${n}条`).join('、'),
        note.sourceUrl || '',
        note.content,
        new Date(note.updatedAt).toLocaleString('zh-CN'),
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  // 同时将标星/已贯通但尚未写长笔记的重点条文也纳入数据库行，方便在 Notion 中统一复盘
  const notedSet = new Set(activeNotes.map((n) => n.articleNo));
  const importantProgs = Object.values(snapshot.progress)
    .filter(
      (p) =>
        (p.status === 'focus' || p.status === 'mastered') && !notedSet.has(p.articleNo)
    )
    .sort((a, b) => a.articleNo - b.articleNo);

  for (const p of importantProgs) {
    const art = articlesByNo.get(p.articleNo);
    rows.push(
      [
        `第${p.articleNo}条【${art?.summaryTitle || ''}】重点研习卡片`,
        `第${p.articleNo}条`,
        art?.summaryTitle || '',
        art ? `${art.bookTitle} / ${art.chapterTitle}` : '',
        '重点法条标记',
        statusLabels[p.status] || '',
        '',
        'https://flk.npc.gov.cn/detail?id=ff808081729d1efe01729d50b5c500bf&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E6%B0%91%E6%B3%95%E5%85%B8',
        art?.fullText || '',
        new Date(p.updatedAt).toLocaleString('zh-CN'),
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  for (const hl of activeHighlights) {
    const art = articlesByNo.get(hl.articleNo);
    rows.push(
      [
        hl.companionTitle
          ? `${hl.companionTitle}·荧光划线`
          : `第${hl.articleNo}条·荧光划线重点`,
        `第${hl.articleNo}条`,
        art?.summaryTitle || '',
        art ? `${art.bookTitle} / ${art.chapterTitle}` : '',
        '荧光笔划线',
        statusLabels[snapshot.progress[hl.articleNo]?.status || 'studying'] || '研习中',
        '',
        '',
        hl.quote,
        new Date(hl.updatedAt).toLocaleString('zh-CN'),
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return rows.join('\r\n');
}

export interface NotionServerConfigStatus {
  ok: boolean;
  hasToken: boolean;
  maskedToken: string;
  notionPageUrl: string;
  notionDatabaseUrl: string;
  updatedAt: number | null;
}

export interface NotionSearchPageItem {
  id: string;
  title: string;
  url: string;
  lastEdited: string;
}

export async function fetchNotionServerConfig(
  hub: HubConnection
): Promise<NotionServerConfigStatus | null> {
  try {
    const res = await hubFetch(hub, '/api/notion/config', {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function saveNotionServerConfig(
  hub: HubConnection,
  payload: {
    notionToken?: string;
    notionPageUrl?: string;
    notionDatabaseUrl?: string;
    clearToken?: boolean;
  }
): Promise<NotionServerConfigStatus & { error?: string }> {
  const res = await hubFetch(hub, '/api/notion/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function searchNotionPages(
  hub: HubConnection,
  query: string,
  notionToken?: string
): Promise<{ ok: boolean; results?: NotionSearchPageItem[]; error?: string }> {
  const res = await hubFetch(hub, '/api/notion/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, notionToken: notionToken || undefined }),
  });
  return res.json();
}

export async function pushCitationCartToNotion(
  hub: HubConnection,
  payload: {
    targetMode: 'append_page' | 'database';
    targetPageId?: string;
    targetPageUrl?: string;
    notionDatabaseUrl?: string;
    notionToken?: string;
    caseTitle?: string;
    compiledText: string;
    items: CitationCartItem[];
  }
): Promise<{ ok: boolean; notionUrl?: string; error?: string }> {
  const originUrl =
    typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.href)
      ? window.location.href
      : undefined;
  const res = await hubFetch(hub, '/api/notion/push-cart', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, originUrl }),
  });
  return res.json();
}

export async function pushSnapshotToNotionApi(
  hub: HubConnection,
  notionToken: string,
  notionPageUrl: string,
  snapshot: SyncSnapshot,
  articlesByNo: Map<number, StatuteArticle>,
  options?: {
    notionDatabaseUrl?: string;
    syncMode?: 'database_rows' | 'snapshot_page';
  }
): Promise<{ ok: boolean; notionUrl?: string; createdCount?: number; error?: string }> {
  const vals = Object.values(snapshot.progress);
  const summaryStats = {
    touched: vals.filter((v) => v.status !== 'unread').length,
    mastered: vals.filter((v) => v.status === 'mastered').length,
    focus: vals.filter((v) => v.status === 'focus').length,
  };

  const focusItems = vals
    .filter((p) => p.status === 'focus' || p.status === 'mastered')
    .sort((a, b) => a.articleNo - b.articleNo)
    .map((p) => {
      const art = articlesByNo.get(p.articleNo);
      return {
        articleNo: p.articleNo,
        badge: p.status === 'mastered' ? '✅ 已贯通' : '⭐ 办案重点',
        summaryTitle: art?.summaryTitle || '',
        bookTitle: art?.bookTitle || '',
      };
    });

  const notes = Object.values(snapshot.notes)
    .filter((n) => !n.deletedAt)
    .sort((a, b) => a.articleNo - b.articleNo)
    .map((n) => ({
      ...n,
      articleTitle: articlesByNo.get(n.articleNo)?.summaryTitle || '',
    }));

  const highlights = Object.values(snapshot.highlights || {})
    .filter((h) => !h.deletedAt)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((h) => ({
      articleNo: h.articleNo,
      companionDocId: h.targetKind === 'companion' ? h.companionItemId || 'companion' : undefined,
      targetLabel:
        h.targetKind === 'companion'
          ? h.companionTitle || '配套司法解释与单行法'
          : `《民法典》第${h.articleNo}条`,
      text: h.quote,
      note: h.comment || '',
    }));

  const originUrl =
    typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.href)
      ? window.location.href
      : undefined;

  const res = await hubFetch(hub, '/api/backup/notion', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      notionToken,
      notionPageUrl,
      notionDatabaseUrl: options?.notionDatabaseUrl,
      syncMode: options?.syncMode || 'snapshot_page',
      summaryStats,
      focusItems,
      notes,
      highlights,
      originUrl,
    }),
  });
  return res.json();
}

export async function runWebdavBackup(
  hub: HubConnection,
  action: 'push' | 'pull',
  webdavUrl: string,
  username: string,
  password: string,
  snapshot?: SyncSnapshot,
  markdownText?: string
): Promise<{ ok: boolean; snapshot?: SyncSnapshot; folderUrl?: string; error?: string }> {
  const res = await hubFetch(hub, '/api/backup/webdav', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action,
      webdavUrl,
      username,
      password,
      snapshotJson: snapshot ? JSON.stringify(snapshot, null, 2) : undefined,
      markdownText,
    }),
  });
  return res.json();
}

export async function fetchDetectedCloudDirs(
  hub: HubConnection
): Promise<{ label: string; path: string }[]> {
  try {
    const res = await hubFetch(hub, '/api/backup/cloud-dirs', {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return data?.dirs || [];
  } catch {
    return [];
  }
}

export async function saveBackupToLocalCloudDir(
  hub: HubConnection,
  targetDir: string,
  snapshotJson: string,
  markdownText: string,
  csvText: string
): Promise<{ ok: boolean; savedDir?: string; error?: string }> {
  const res = await hubFetch(hub, '/api/backup/local-dir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetDir,
      snapshotJson,
      markdownText,
      csvText,
    }),
  });
  return res.json();
}
