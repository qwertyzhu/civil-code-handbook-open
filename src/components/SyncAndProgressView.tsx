import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Cloud,
  CloudUpload,
  Download,
  ExternalLink,
  FileDown,
  FileSpreadsheet,
  FolderSync,
  HardDrive,
  RefreshCw,
  Send,
  Smartphone,
  Upload,
  Wifi,
} from 'lucide-react';
import type {
  BackupTargetsConfig,
  BookMeta,
  StatuteArticle,
  SyncConfig,
  SyncSnapshot,
} from '../types';
import { changeHubBaseUrl } from '../lib/hubApi';
import { getPwaState, subscribePwaState, type PwaState } from '../lib/pwaStatus';
import {
  exportNotionDatabaseCsv,
  exportObsidianMarkdown,
  fetchDetectedCloudDirs,
  fetchNotionServerConfig,
  loadBackupTargetsConfig,
  pushSnapshotToNotionApi,
  runWebdavBackup,
  saveBackupTargetsConfig,
  saveBackupToLocalCloudDir,
  saveNotionServerConfig,
  type NotionServerConfigStatus,
  type ServerHealthInfo,
} from '../lib/syncEngine';

interface SyncAndProgressViewProps {
  books: BookMeta[];
  articlesByNo: Map<number, StatuteArticle>;
  snapshot: SyncSnapshot;
  config: SyncConfig;
  serverHealth: ServerHealthInfo | null;
  syncStatusText: string;
  isSyncing: boolean;
  onUpdateConfig: (next: SyncConfig) => void;
  onManualSync: () => void;
  onImportSnapshotJson: (incoming: SyncSnapshot) => void;
  onSelectBookStart: (articleNo: number) => void;
}

export const SyncAndProgressView: React.FC<SyncAndProgressViewProps> = ({
  books,
  articlesByNo,
  snapshot,
  config,
  serverHealth,
  syncStatusText,
  isSyncing,
  onUpdateConfig,
  onManualSync,
  onImportSnapshotJson,
  onSelectBookStart,
}) => {
  const [draftConfig, setDraftConfig] = useState<SyncConfig>(config);
  const [backupCfg, setBackupCfg] = useState<BackupTargetsConfig>(() =>
    loadBackupTargetsConfig()
  );
  const [cloudDirs, setCloudDirs] = useState<{ label: string; path: string }[]>([]);
  const [backupTab, setBackupTab] = useState<'notion' | 'webdav' | 'localcloud'>('notion');
  const [backupBusy, setBackupBusy] = useState(false);
  const [pwaState, setPwaState] = useState<PwaState>(() => getPwaState());

  useEffect(() => subscribePwaState(setPwaState), []);
  const [notionServerStatus, setNotionServerStatus] = useState<NotionServerConfigStatus | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<{
    ok: boolean;
    msg: string;
    linkUrl?: string;
  } | null>(null);

  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [selectedPairBase, setSelectedPairBase] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraftConfig(config);
  }, [config]);

  useEffect(() => {
    fetchNotionServerConfig(config).then((st) => {
      if (!st) return;
      setNotionServerStatus(st);
      setBackupCfg((prev) => {
        const next = {
          ...prev,
          notionPageUrl: prev.notionPageUrl || st.notionPageUrl,
          notionDatabaseUrl: prev.notionDatabaseUrl || st.notionDatabaseUrl,
        };
        saveBackupTargetsConfig(next);
        return next;
      });
    });
  }, [config]);

  useEffect(() => {
    fetchDetectedCloudDirs(config).then((dirs) => {
      setCloudDirs(dirs);
      if (dirs.length > 0 && !backupCfg.localCloudDir) {
        const next = { ...backupCfg, localCloudDir: dirs[0].path };
        setBackupCfg(next);
        saveBackupTargetsConfig(next);
      }
    });
  }, [config]);

  const validLanUrls = useMemo(
    () => (serverHealth?.lanUrls || []).filter((u) => !u.includes('//198.18.')),
    [serverHealth]
  );

  const isFileProtocol =
    typeof window !== 'undefined' && window.location.protocol === 'file:';

  const pairUrl = useMemo(() => {
    const fallbackOrigin = isFileProtocol
      ? 'http://127.0.0.1:3721'
      : window.location.origin;
    const base = selectedPairBase || validLanUrls[0] || fallbackOrigin;
    const cleanBase = base.replace(/\/+$/, '');
    return `${cleanBase}/?syncKey=${encodeURIComponent(config.syncKey)}`;
  }, [selectedPairBase, validLanUrls, config.syncKey, isFileProtocol]);

  useEffect(() => {
    QRCode.toDataURL(pairUrl, { width: 220, margin: 1.5 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [pairUrl]);

  const heatmapDays = useMemo(() => {
    const days: { key: string; count: number; label: string }[] = [];
    const now = new Date();
    for (let i = 55; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const key = `${y}-${m}-${day}`;
      days.push({
        key,
        count: snapshot.dailyStudyCount[key] || 0,
        label: `${m}/${day}`,
      });
    }
    return days;
  }, [snapshot.dailyStudyCount]);

  const statsSummary = useMemo(() => {
    const vals = Object.values(snapshot.progress);
    return {
      touched: vals.filter((v) => v.status !== 'unread').length,
      mastered: vals.filter((v) => v.status === 'mastered').length,
      focus: vals.filter((v) => v.status === 'focus').length,
      notes: Object.values(snapshot.notes).filter((n) => !n.deletedAt).length,
    };
  }, [snapshot]);

  const updateBackupField = (patch: Partial<BackupTargetsConfig>) => {
    const next = { ...backupCfg, ...patch };
    setBackupCfg(next);
    saveBackupTargetsConfig(next);
  };

  // 下载类导出（纯浏览器端即可完成，支持 file:// 离线版）
  const handleDownloadMarkdown = () => {
    const md = exportObsidianMarkdown(snapshot, articlesByNo);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `民法典诉讼与非诉实务笔记_${snapshot.syncKey}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadNotionCsv = () => {
    const csv = '\uFEFF' + exportNotionDatabaseCsv(snapshot, articlesByNo);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Notion数据库导入表_民法典实务笔记_${snapshot.syncKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `civil_code_sync_backup_${snapshot.syncKey}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as SyncSnapshot;
        if (parsed && typeof parsed === 'object') {
          onImportSnapshotJson(parsed);
          setBackupFeedback({ ok: true, msg: '已成功从本地 JSON 备份包无损合并恢复！' });
        }
      } catch {
        setBackupFeedback({ ok: false, msg: '备份 JSON 文件格式解析失败' });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // 1. 保存 Notion 令牌与目标链接至总控服务端（电脑/手机共享）
  const handleSaveNotionServer = async () => {
    setBackupBusy(true);
    setBackupFeedback(null);
    try {
      const res = await saveNotionServerConfig(config, {
        notionToken: backupCfg.notionToken.trim() || undefined,
        notionPageUrl: backupCfg.notionPageUrl.trim(),
        notionDatabaseUrl: backupCfg.notionDatabaseUrl.trim(),
      });
      if (res.ok) {
        setNotionServerStatus(res);
        setBackupFeedback({
          ok: true,
          msg: res.hasToken
            ? `已保存至总控服务端（${res.maskedToken}），以后电脑与手机均无需再填 Token，可直接推送笔记和引文篮！`
            : '已更新服务端 Notion 页面与数据库目标链接（尚未填写 Token）。',
        });
      } else {
        setBackupFeedback({ ok: false, msg: res.error || '保存 Notion 服务端配置失败' });
      }
    } catch (err) {
      setBackupFeedback({
        ok: false,
        msg: `保存失败：${err instanceof Error ? err.message : '请确认后台总控服务在线'}`,
      });
    } finally {
      setBackupBusy(false);
    }
  };

  // 1b. 推送至 Notion API（支持结构化写入数据库 或 生成全量快照子页）
  const handlePushNotion = async (syncMode: 'database_rows' | 'snapshot_page') => {
    setBackupBusy(true);
    setBackupFeedback(null);
    try {
      const res = await pushSnapshotToNotionApi(
        config,
        backupCfg.notionToken,
        backupCfg.notionPageUrl,
        snapshot,
        articlesByNo,
        {
          notionDatabaseUrl: backupCfg.notionDatabaseUrl,
          syncMode,
        }
      );
      if (res.ok && res.notionUrl) {
        updateBackupField({ lastNotionPageUrl: res.notionUrl });
        setBackupFeedback({
          ok: true,
          msg:
            syncMode === 'database_rows'
              ? `已结构化写入 ${res.createdCount || 1} 条笔记/荧光划线至 Notion「律师研习笔记与办案摘录库」！`
              : '已成功生成包含重点标星、荧光划线与实务笔记的 Notion 全量快照子页！',
          linkUrl: res.notionUrl,
        });
      } else {
        setBackupFeedback({
          ok: false,
          msg: res.error || 'Notion 推送失败，请确认后台服务已运行且已在 Notion 研习中心右上角 Connections 添加集成',
        });
      }
    } catch (err) {
      setBackupFeedback({
        ok: false,
        msg: `推送异常：${err instanceof Error ? err.message : '请确认后台同步服务已运行后重试'}`,
      });
    } finally {
      setBackupBusy(false);
    }
  };

  // 2. WebDAV 第三方网盘推送与拉取
  const handleWebdavAction = async (action: 'push' | 'pull') => {
    setBackupBusy(true);
    setBackupFeedback(null);
    try {
      const md = action === 'push' ? exportObsidianMarkdown(snapshot, articlesByNo) : undefined;
      const res = await runWebdavBackup(
        config,
        action,
        backupCfg.webdavUrl,
        backupCfg.webdavUsername,
        backupCfg.webdavPassword,
        snapshot,
        md
      );
      if (!res.ok) {
        setBackupFeedback({ ok: false, msg: res.error || 'WebDAV 操作失败' });
      } else if (action === 'pull' && res.snapshot) {
        onImportSnapshotJson(res.snapshot);
        setBackupFeedback({
          ok: true,
          msg: '已从第三方网盘拉取最新快照并与本机学习进度合并完成！',
        });
      } else {
        setBackupFeedback({
          ok: true,
          msg: `已成功备份 JSON 快照与 Markdown 笔记汇编至网盘目录：${res.folderUrl}`,
        });
      }
    } catch (err) {
      setBackupFeedback({
        ok: false,
        msg: `网盘连接异常：${err instanceof Error ? err.message : '请确保同步服务已启动'}`,
      });
    } finally {
      setBackupBusy(false);
    }
  };

  // 3. 本地 iCloud Drive / 飞书 / 百度网盘 / OneDrive 同步目录一键镜像直存
  const handleSaveToCloudFolder = async () => {
    setBackupBusy(true);
    setBackupFeedback(null);
    try {
      const md = exportObsidianMarkdown(snapshot, articlesByNo);
      const csv = exportNotionDatabaseCsv(snapshot, articlesByNo);
      const jsonStr = JSON.stringify(snapshot, null, 2);
      const res = await saveBackupToLocalCloudDir(
        config,
        backupCfg.localCloudDir,
        jsonStr,
        md,
        csv
      );
      if (res.ok) {
        setBackupFeedback({
          ok: true,
          msg: `已一键写入网盘同步目录：${res.savedDir}（同时生成 Markdown 笔记、Notion 导入 CSV 与全量 JSON 快照）`,
        });
      } else {
        setBackupFeedback({ ok: false, msg: res.error || '目录写入失败' });
      }
    } catch (err) {
      setBackupFeedback({
        ok: false,
        msg: `写入失败：${err instanceof Error ? err.message : '请确保同步服务已启动'}`,
      });
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <div className="space-y-5 pb-20 lg:pb-8">
      {/* 顶部总览指标卡 */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        {[
          { label: '已研习覆盖条文', val: `${statsSummary.touched} / 1260`, sub: '全本覆盖进度' },
          { label: '已融会贯通', val: `${statsSummary.mastered} 条`, sub: '实务烂熟于心' },
          { label: '⭐ 办案重点标记', val: `${statsSummary.focus} 条`, sub: '高频待反复强化' },
          { label: '双链实务笔记', val: `${statsSummary.notes} 篇`, sub: '支持 Notion/网盘备份' },
        ].map((item, i) => (
          <div
            key={i}
            className="rounded-2xl bg-white border border-slate-200/90 p-4 shadow-xs"
          >
            <div className="text-xs text-slate-500">{item.label}</div>
            <div className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1">
              {item.val}
            </div>
            <div className="text-[11px] text-amber-700 mt-0.5">{item.sub}</div>
          </div>
        ))}
      </div>

      {/* 离线缓存与联网边界状态条 */}
      <div className="rounded-2xl bg-white border border-slate-200/90 px-4 py-3 flex items-start justify-between gap-3 flex-wrap text-xs shadow-2xs">
        <div className="space-y-0.5 min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-slate-900">当前运行与离线缓存状态：</span>
            <span
              className={`px-2 py-0.5 rounded-full font-bold text-[11px] ${
                pwaState.capability === 'ready' || pwaState.capability === 'standalone_file'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : pwaState.capability === 'caching'
                  ? 'bg-amber-50 text-amber-900 border border-amber-200'
                  : pwaState.capability === 'failed'
                  ? 'bg-rose-50 text-rose-800 border border-rose-200'
                  : 'bg-slate-100 text-slate-700 border border-slate-200'
              }`}
            >
              {pwaState.shortLabel}
            </span>
          </div>
          <p className="text-slate-600 leading-relaxed">{pwaState.detailText}</p>
        </div>
        <div className="text-[11px] text-slate-500 shrink-0">
          本地存储：IndexedDB + LocalStorage · 联网能力：AI / 云备份 / 多端同步
        </div>
      </div>

      {/* 全新核心模块：导出与云备份中心（Notion + 第三方网盘 WebDAV + iCloud/网盘同步盘 + Obsidian） */}
      <div className="rounded-2xl bg-white border border-slate-200/90 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <CloudUpload className="w-5 h-5 text-indigo-600" />
              <h2 className="font-bold text-slate-900 text-base sm:text-lg">
                多平台知识库导出与第三方网盘容灾备份仓
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              支持一键同步到你的 Notion 空间、坚果云/绿联 NAS/Alist 等第三方网盘（WebDAV），或直接镜像存入本机 iCloud Drive / 飞书 / 百度 / OneDrive 同步盘。
            </p>
          </div>

          {/* 免配置快捷文件下载栏 */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={handleDownloadNotionCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-950 text-xs font-semibold transition"
              title="下载后在 Notion 点击 Import -> CSV 即可生成带分类标签的多维数据库"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-600" />
              导出 Notion 数据库表 (.csv)
            </button>
            <button
              onClick={handleDownloadMarkdown}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white hover:bg-slate-800 text-xs font-semibold transition"
            >
              <FileDown className="w-3.5 h-3.5 text-amber-300" />
              导出 Obsidian 双链笔记 (.md)
            </button>
            <button
              onClick={handleDownloadJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5" /> 全量备份 (.json)
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium"
            >
              <Upload className="w-3.5 h-3.5" /> 恢复备份
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json"
              onChange={handleImportFile}
              className="hidden"
            />
          </div>
        </div>

        {/* 三大直连云备份切换签 */}
        <div className="flex gap-2 border-b border-slate-100 pb-2 text-xs font-semibold overflow-x-auto">
          {[
            { id: 'notion', label: '📓 Notion 页面 API 一键直推' },
            { id: 'webdav', label: '☁️ 第三方网盘 WebDAV（坚果云 / 绿联NAS / Alist）' },
            { id: 'localcloud', label: '📂 iCloud / 飞书 / 百度 / OneDrive 本地同步盘直存' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setBackupTab(t.id as typeof backupTab);
                setBackupFeedback(null);
              }}
              className={`px-3 py-1.5 rounded-xl whitespace-nowrap transition ${
                backupTab === t.id
                  ? 'bg-slate-900 text-amber-300'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* 1. Notion API 直连面板 */}
        {backupTab === 'notion' && (
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="text-slate-600 leading-relaxed flex-1">
                填写你自己的 Notion Integration Token 以及目标数据库/父页面链接（或在服务端通过环境变量 <code className="font-mono">NOTION_TOKEN</code> / <code className="font-mono">NOTION_HUB_PAGE_URL</code> / <code className="font-mono">NOTION_NOTES_DB_URL</code> 注入）。保存至服务端后，多终端可免填复用。
              </p>
              {backupCfg.notionPageUrl && (
                <a
                  href={backupCfg.notionPageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold hover:bg-indigo-100 shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> 打开 Notion 目标页 ↗
                </a>
              )}
            </div>

            {notionServerStatus?.hasToken && (
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-emerald-800 font-medium flex items-center justify-between gap-2 flex-wrap">
                <span>
                  ✅ NAS / 总控服务端已托管 Notion Token（<code className="font-mono">{notionServerStatus.maskedToken}</code>），手机端免填可用
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Notion Integration Token
                </label>
                <input
                  type="password"
                  value={backupCfg.notionToken}
                  onChange={(e) => updateBackupField({ notionToken: e.target.value })}
                  placeholder={notionServerStatus?.hasToken ? '服务端已保存（留空则沿用）' : '粘贴你的 Notion Integration Token'}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  结构化笔记数据库链接（推荐归档目标）
                </label>
                <input
                  value={backupCfg.notionDatabaseUrl}
                  onChange={(e) => updateBackupField({ notionDatabaseUrl: e.target.value })}
                  placeholder="https://www.notion.so/<your-database-id>"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  研习中心父页面链接（全量快照页目标）
                </label>
                <input
                  value={backupCfg.notionPageUrl}
                  onChange={(e) => updateBackupField({ notionPageUrl: e.target.value })}
                  placeholder="https://www.notion.so/<your-page-id>"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  disabled={backupBusy}
                  onClick={handleSaveNotionServer}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold transition disabled:opacity-50"
                >
                  💾 保存至总控服务端（多端共享）
                </button>
                {backupCfg.lastNotionPageUrl && (
                  <a
                    href={backupCfg.lastNotionPageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-indigo-700 font-semibold hover:underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> 打开上次同步页面↗
                  </a>
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  disabled={backupBusy}
                  onClick={() => handlePushNotion('snapshot_page')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 disabled:opacity-50 text-slate-900 font-bold transition"
                >
                  <Send className="w-3.5 h-3.5" />
                  生成全量快照子页
                </button>
                <button
                  disabled={backupBusy}
                  onClick={() => handlePushNotion('database_rows')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-amber-300 font-bold transition"
                >
                  <Send className="w-3.5 h-3.5" />
                  {backupBusy ? '正在写入 Notion…' : '写入 Notion 笔记库（含划线）'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 2. WebDAV 第三方网盘双向备份面板 */}
        {backupTab === 'webdav' && (
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-4 space-y-3 text-xs">
            <p className="text-slate-600 leading-relaxed">
              💡 原生兼容 <strong>坚果云 WebDAV</strong>（<code className="bg-white px-1 rounded">https://dav.jianguoyun.com/dav/</code>）、<strong>绿联云 NAS / 群晖 WebDAV</strong>，以及通过 <strong>Alist / OpenList</strong> 挂载的百度网盘、阿里云盘、夸克网盘、OneDrive。每次备份自动在网盘 <code className="bg-white px-1 rounded">/CivilCodeHandbook/</code> 目录生成最新 JSON 快照、可读 Markdown 笔记汇编及按日归档副本。
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">WebDAV 服务器地址</label>
                <input
                  value={backupCfg.webdavUrl}
                  onChange={(e) => updateBackupField({ webdavUrl: e.target.value })}
                  placeholder="留空使用总控默认 WebDAV 地址"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">网盘账号 / 邮箱</label>
                <input
                  value={backupCfg.webdavUsername}
                  onChange={(e) => updateBackupField({ webdavUsername: e.target.value })}
                  placeholder="登录账号"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  WebDAV 应用专用密码
                </label>
                <input
                  type="password"
                  value={backupCfg.webdavPassword}
                  onChange={(e) => updateBackupField({ webdavPassword: e.target.value })}
                  placeholder="应用密码"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                disabled={backupBusy}
                onClick={() => handleWebdavAction('pull')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold transition"
              >
                <Download className="w-3.5 h-3.5" /> 从网盘拉取恢复
              </button>
              <button
                disabled={backupBusy}
                onClick={() => handleWebdavAction('push')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-amber-300 font-bold transition"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                {backupBusy ? '正在上传网盘…' : '推送备份至第三方网盘'}
              </button>
            </div>
          </div>
        )}

        {/* 3. 本地已挂载云盘目录（iCloud Drive / 飞书 / 百度 / OneDrive）一键镜像直存 */}
        {backupTab === 'localcloud' && (
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-4 space-y-3 text-xs">
            <p className="text-slate-600 leading-relaxed">
              💡 <strong>零账号零配置最省心方案</strong>：直接写入你电脑上已登录的 <strong>Apple iCloud Drive</strong> 或其他网盘同步目录（飞书云盘、WPS云、OneDrive、百度网盘同步文件夹），一键同时生成 <code className="bg-white px-1 rounded">.md</code> 笔记汇编、<code className="bg-white px-1 rounded">.csv</code> Notion 导入表与 <code className="bg-white px-1 rounded">.json</code> 进度备份，系统云盘会自动在后台帮你同步上云并在手机「文件」App 中随时查阅！
            </p>
            {cloudDirs.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-slate-500 font-medium">检测到本机可用云盘目录：</span>
                {cloudDirs.map((d) => (
                  <button
                    type="button"
                    key={d.path}
                    onClick={() => updateBackupField({ localCloudDir: d.path })}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition ${
                      backupCfg.localCloudDir === d.path
                        ? 'bg-amber-500 border-amber-500 text-slate-950'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-amber-50'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={backupCfg.localCloudDir}
                onChange={(e) => updateBackupField({ localCloudDir: e.target.value })}
                placeholder="输入本机网盘同步文件夹路径（如 ~/Library/Mobile Documents/com~apple~CloudDocs/民法典备份）"
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
              />
              <button
                disabled={backupBusy}
                onClick={handleSaveToCloudFolder}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-amber-300 font-bold shrink-0 transition"
              >
                <FolderSync className="w-3.5 h-3.5" />
                {backupBusy ? '写入中…' : '一键镜像备份至该网盘目录'}
              </button>
            </div>
          </div>
        )}

        {backupFeedback && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 flex-wrap ${
              backupFeedback.ok
                ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border border-rose-200 text-rose-800'
            }`}
          >
            <span>{backupFeedback.msg}</span>
            {backupFeedback.linkUrl && (
              <a
                href={backupFeedback.linkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 underline font-bold text-indigo-800"
              >
                打开 Notion 查看 <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* 左栏：手机 PWA 扫码安装与多端实时接力配置 */}
        <div className="lg:col-span-6 rounded-2xl bg-white border border-slate-200/90 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <Smartphone className="w-5 h-5 text-amber-600" />
              <h2 className="font-bold text-slate-900 text-base">
                手机与电脑跨端实时同步中心（免费双引擎）
              </h2>
            </div>
            <button
              onClick={onManualSync}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-amber-300 text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              立即同步
            </button>
          </div>

          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-950 flex items-center justify-between gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Wifi className="w-4 h-4 text-emerald-600" /> 当前同步状态：{syncStatusText}
            </span>
            {snapshot.lastSyncedAt && (
              <span className="text-emerald-800">
                上次同步：{new Date(snapshot.lastSyncedAt).toLocaleTimeString('zh-CN')}
              </span>
            )}
          </div>

          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 flex flex-col sm:flex-row items-center gap-4">
            {qrDataUrl && (
              <img
                src={qrDataUrl}
                alt="手机扫码同步安装 PWA"
                className="w-36 h-36 rounded-xl border border-slate-200 bg-white p-1.5 shrink-0"
              />
            )}
            <div className="space-y-2 text-xs text-slate-700 flex-1">
              <div className="font-bold text-slate-900 text-sm">
                📱 手机扫码一键配对 & 安装桌面 PWA 应用
              </div>
              <p className="leading-relaxed">
                1. 手机与电脑处于同一 Wi-Fi（或使用 Tailscale 异地直连）时，用手机相机扫描二维码直接打开；
                <br />
                2. iPhone Safari 点击「分享 → 添加到主屏幕」，Android Chrome 点击「安装应用」，即刻拥有全屏 App；
                <br />
                3. 二维码已自动附带同步口令 <code className="px-1 py-0.5 bg-amber-100 text-amber-900 rounded">{config.syncKey}</code>，手机学到哪一章，电脑端毫秒级弹出接力提示！
              </p>
              {validLanUrls.length > 1 && (
                <select
                  value={selectedPairBase || validLanUrls[0]}
                  onChange={(e) => setSelectedPairBase(e.target.value)}
                  className="mt-1 px-2 py-1 rounded border border-slate-200 bg-white text-xs"
                >
                  {validLanUrls.map((u) => (
                    <option key={u} value={u}>
                      {u.includes('//100.') ? `Tailscale 异地直连：${u}` : `Wi-Fi 局域网入口：${u}`}
                    </option>
                  ))}
                </select>
              )}
              <div className="text-[11px] text-slate-500 break-all">
                配对链接：{pairUrl}
              </div>
            </div>
          </div>

          <div className="space-y-3 pt-2 border-t border-slate-100 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  跨端同步空间口令
                </label>
                <input
                  value={draftConfig.syncKey}
                  onChange={(e) =>
                    setDraftConfig({ ...draftConfig, syncKey: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  当前终端显示名称
                </label>
                <input
                  value={draftConfig.deviceName}
                  onChange={(e) =>
                    setDraftConfig({ ...draftConfig, deviceName: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
            </div>

            <details open className="rounded-xl border border-slate-200 p-3 bg-slate-50/50">
              <summary className="cursor-pointer font-semibold text-slate-800 flex items-center gap-1.5">
                <Cloud className="w-4 h-4 text-indigo-600" />
                24小时总控中心地址切换（绿联 NAS Docker 总控 / 本机服务 / GitHub Gist）
              </summary>
              <div className="mt-3 space-y-2.5 text-slate-600">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    总控服务器地址（若直接通过 NAS 网址访问留空即可；若在本地双击 HTML 想连 NAS 总控可点选下方预设）
                  </label>
                  <div className="flex items-center gap-1.5 flex-wrap mb-1.5">
                    {[
                      { label: '当前同源入口（默认）', val: '' },
                      { label: '本机服务 (localhost:3721)', val: 'http://localhost:3721' },
                    ].map((preset) => (
                      <button
                        type="button"
                        key={preset.label}
                        onClick={() =>
                          setDraftConfig((draft) => changeHubBaseUrl(draft, preset.val))
                        }
                        className={`px-2 py-1 rounded-lg border text-[11px] font-semibold transition ${
                          draftConfig.serverBaseUrl === preset.val
                            ? 'bg-slate-900 border-slate-900 text-amber-300'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-amber-50'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <input
                    value={draftConfig.serverBaseUrl}
                    onChange={(e) =>
                      setDraftConfig(changeHubBaseUrl(draftConfig, e.target.value))
                    }
                    placeholder="留空即连接当前打开网址所在总控服务"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                  />
                </div>
                <label className="block font-medium text-slate-700">
                  总控访问令牌（服务端未设置时留空）
                  <input
                    type="password"
                    autoComplete="off"
                    value={draftConfig.hubAccessToken}
                    onChange={(e) =>
                      setDraftConfig({ ...draftConfig, hubAccessToken: e.target.value })
                    }
                    className="mt-1 w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      GitHub Gist Token（选填）
                    </label>
                    <input
                      type="password"
                      value={draftConfig.gistToken}
                      onChange={(e) =>
                        setDraftConfig({ ...draftConfig, gistToken: e.target.value })
                      }
                      placeholder="粘贴 GitHub Token（仅需 gist 权限）"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      私密 Gist ID（首次留空自动创建）
                    </label>
                    <input
                      value={draftConfig.gistId}
                      onChange={(e) =>
                        setDraftConfig({ ...draftConfig, gistId: e.target.value })
                      }
                      placeholder="自动回填"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                </div>
              </div>
            </details>

            <div className="flex justify-end">
              <button
                onClick={() => onUpdateConfig(draftConfig)}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition"
              >
                保存同步配置并立即对账
              </button>
            </div>
          </div>
        </div>

        {/* 右栏：七编点亮地图 + 56天研习热力图 */}
        <div className="lg:col-span-6 space-y-5">
          <div className="rounded-2xl bg-white border border-slate-200/90 p-5 sm:p-6 space-y-3.5">
            <h2 className="font-bold text-slate-900 text-base">
              《民法典》七编研习点亮地图
            </h2>
            <div className="space-y-3">
              {books.map((b) => {
                let touched = 0;
                let mastered = 0;
                for (let no = b.startArticle; no <= b.endArticle; no++) {
                  const st = snapshot.progress[no]?.status;
                  if (st && st !== 'unread') touched++;
                  if (st === 'mastered') mastered++;
                }
                const pct = b.articleCount > 0 ? Math.round((touched / b.articleCount) * 100) : 0;
                return (
                  <div
                    key={b.bookId}
                    onClick={() => onSelectBookStart(b.startArticle)}
                    className="cursor-pointer group space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-800 group-hover:text-amber-700">
                        {b.bookTitle}{' '}
                        <span className="font-normal text-slate-400">
                          （第{b.startArticle}–{b.endArticle}条）
                        </span>
                      </span>
                      <span className="text-slate-600">
                        已学 {touched}/{b.articleCount} · 贯通 {mastered}（{pct}%）
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all"
                        style={{ width: `${Math.max(pct, touched > 0 ? 3 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200/90 p-5 sm:p-6 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-slate-900 text-base">近 8 周实务研习热力图</h2>
              <span className="text-[11px] text-slate-400">自动跨设备汇总每日学习动作</span>
            </div>
            <div className="grid grid-cols-14 gap-1.5">
              {heatmapDays.map((d) => {
                const bg =
                  d.count === 0
                    ? 'bg-slate-100'
                    : d.count < 4
                    ? 'bg-emerald-200'
                    : d.count < 10
                    ? 'bg-emerald-400'
                    : 'bg-emerald-600';
                return (
                  <div
                    key={d.key}
                    title={`${d.key}：${d.count} 次研习记录`}
                    className={`aspect-square rounded-sm ${bg}`}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
