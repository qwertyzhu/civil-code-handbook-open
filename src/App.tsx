import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookMarked,
  BookOpen,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudCog,
  Flame,
  GitBranch,
  Library,
  Menu,
  Monitor,
  Moon,
  RefreshCw,
  Scale,
  Search,
  Settings,
  Smartphone,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import type {
  CitationCartItem,
  CompanionDocItem,
  CompanionLegalDoc,
  CorpusData,
  FsrsRating,
  HighlightColor,
  MasteryStatus,
  NoteCategory,
  StatuteArticle,
  SyncConfig,
  SyncSnapshot,
} from './types';
import {
  createLocalSnapshotPersistence,
  getOrCreateDeviceId,
  loadLocalSnapshot,
  loadSyncConfig,
  mergeImportedSnapshot,
  saveSyncConfig,
  todayKey,
} from './lib/localStore';
import { scheduleFsrsCard } from './lib/fsrs';
import { saveNoteToSnapshot } from './lib/noteSave';
import {
  checkServerHealth,
  subscribeLiveSyncEvents,
  type ServerHealthInfo,
} from './lib/syncEngine';
import { createSyncQueue, syncCurrentSnapshot } from './lib/syncQueue';
import { CommandPalette } from './components/CommandPalette';
import { ArticleStudyPane } from './components/ArticleStudyPane';
import { CompanionLibraryView } from './components/CompanionLibraryView';
import { ThematicRoutesView } from './components/ThematicRoutesView';
import { PracticeArenaView } from './components/PracticeArenaView';
import { SyncAndProgressView } from './components/SyncAndProgressView';
import { AiTutorDrawer } from './components/AiTutorDrawer';
import { TextSelectionPopover, type SelectionContextMeta } from './components/TextSelectionPopover';
import { CompanionSplitDrawer } from './components/CompanionSplitDrawer';
import { CitationCartDrawer } from './components/CitationCartDrawer';
import { DailyStudyModal } from './components/DailyStudyModal';
import { NotebookHubView } from './components/NotebookHubView';
import { buildAutoFlashcardForArticle } from './lib/autoCard';
import { getLocalTodayIso } from './lib/legalDeadline';
import {
  getActiveCards,
  getDueCards,
  watchFlashcardDueTimes,
} from './lib/flashcardDueQueue';
import {
  applyPendingPwaUpdate,
  dismissPwaUpdate,
  getPwaState,
  subscribePwaState,
  type PwaState,
} from './lib/pwaStatus';
import {
  applyThemePreference,
  isApplePlatform,
  loadThemePreference,
  saveThemePreference,
  type ThemePreference,
} from './lib/theme';
import type { AiContextTarget } from './lib/aiTutor';

export const App: React.FC = () => {
  const [corpus, setCorpus] = useState<CorpusData | null>(
    () => (typeof window !== 'undefined' && window.__INLINE_CORPUS__) || null
  );
  const [loadError, setLoadError] = useState<string | null>(null);

  const [syncConfig, setSyncConfig] = useState<SyncConfig>(() => {
    const base = loadSyncConfig();
    const urlSyncKey = new URLSearchParams(window.location.search).get('syncKey')?.trim();
    if (urlSyncKey) {
      const updated = { ...base, syncKey: urlSyncKey };
      saveSyncConfig(updated);
      return updated;
    }
    return base;
  });
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);

  const [snapshot, setSnapshot] = useState<SyncSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<
    'read' | 'library' | 'routes' | 'arena' | 'notes' | 'sync'
  >('read');
  const [currentArticleNo, setCurrentArticleNo] = useState<number>(1);
  const [selectedCompanionDocId, setSelectedCompanionDocId] =
    useState<string>('hetong_tongze_2023');
  const [highlightCompanionItemId, setHighlightCompanionItemId] = useState<
    string | null
  >(null);
  const [returnCivilArticleNo, setReturnCivilArticleNo] = useState<number | null>(null);
  const [splitCompanion, setSplitCompanion] = useState<{
    open: boolean;
    docId: string;
    itemId: string | null;
  }>({ open: false, docId: 'hetong_tongze_2023', itemId: null });

  const [citationCart, setCitationCart] = useState<CitationCartItem[]>([]);
  const [dailyModalOpen, setDailyModalOpen] = useState(false);
  const [aiPrefillPrompt, setAiPrefillPrompt] = useState<{
    id: string;
    text: string;
  } | null>(null);
  const [quoteInject, setQuoteInject] = useState<{
    id: string;
    quote: string;
  } | null>(null);
  const [globalToast, setGlobalToast] = useState<string | null>(null);
  const [activeRouteId, setActiveRouteId] = useState<string | null>(null);
  const [articleHistory, setArticleHistory] = useState<number[]>([]);

  // 左侧目录树状态
  const [expandedBookId, setExpandedBookId] = useState<string>('book-1');
  const [expandedChapterId, setExpandedChapterId] = useState<string>('book-1-chap-1');
  const [sidebarFilter, setSidebarFilter] = useState<'all' | 's' | 'focus'>('all');
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiTarget, setAiTarget] = useState<AiContextTarget | null>(null);

  // 同步状态与跨端接力横幅
  const [serverHealth, setServerHealth] = useState<ServerHealthInfo | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatusText, setSyncStatusText] = useState('本地优先就绪');
  const [localSaveFailed, setLocalSaveFailed] = useState(false);
  const [dismissedPeerTs, setDismissedPeerTs] = useState<number>(0);
  const [dueNow, setDueNow] = useState<number>(() => Date.now());
  const [pwaState, setPwaState] = useState<PwaState>(() => getPwaState());
  const [themePref, setThemePref] = useState<ThemePreference>(() => loadThemePreference());
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const todayIso = useMemo(() => getLocalTodayIso(), []);
  // 全局效力查询基准日：贯穿法规库、同屏对照、全局检索(⌘K)与 AI 助教，不代表个案当然适用
  const [asOfDate, setAsOfDate] = useState<string>(() => getLocalTodayIso());
  const [focusCaseRequest, setFocusCaseRequest] = useState<{ id: string; caseId: string } | null>(null);
  const isMac = useMemo(() => isApplePlatform(), []);

  useEffect(() => {
    applyThemePreference(themePref);
    if (themePref !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyThemePreference('system');
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [themePref]);

  useEffect(() => subscribePwaState(setPwaState), []);

  useEffect(() => {
    if (!settingsMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsMenuOpen]);

  const allActiveFlashcards = useMemo(
    () => (snapshot ? getActiveCards(Object.values(snapshot.flashcards)) : []),
    [snapshot?.flashcards]
  );

  useEffect(
    () => watchFlashcardDueTimes(allActiveFlashcards, setDueNow),
    [allActiveFlashcards]
  );

  const snapshotRef = useRef<SyncSnapshot | null>(null);
  const syncConfigRef = useRef(syncConfig);
  const syncTimerRef = useRef<number | null>(null);

  // 1. 加载离线优先法典与司法解释全量数据包（附带版本指纹防止旧版缓存冲突）
  useEffect(() => {
    if (corpus) return;
    fetch('./data/corpus.json?v=20261209-open-v102')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: CorpusData) => setCorpus(data))
      .catch((err) => setLoadError(err instanceof Error ? err.message : String(err)));
  }, [corpus]);

  const articlesByNo = useMemo(() => {
    const map = new Map<number, StatuteArticle>();
    if (corpus) {
      for (const a of corpus.articles) map.set(a.articleNo, a);
    }
    return map;
  }, [corpus]);

  const { companionDocsById, companionItemsById } = useMemo(() => {
    const docMap = new Map<string, CompanionLegalDoc>();
    const itemMap = new Map<string, CompanionDocItem>();
    if (corpus?.companionDocs) {
      for (const doc of corpus.companionDocs) {
        docMap.set(doc.docId, doc);
        for (const it of doc.items) {
          itemMap.set(it.id, it);
        }
      }
    }
    return { companionDocsById: docMap, companionItemsById: itemMap };
  }, [corpus]);

  // 定位某个条文所属的编与章以自动展开左侧树
  const expandTreeForArticle = useCallback(
    (artNo: number) => {
      if (!corpus) return;
      for (const b of corpus.books) {
        if (artNo >= b.startArticle && artNo <= b.endArticle) {
          setExpandedBookId(b.bookId);
          const ch = b.chapters.find(
            (c) => artNo >= c.startArticle && artNo <= c.endArticle
          );
          if (ch) setExpandedChapterId(ch.id);
          break;
        }
      }
    },
    [corpus]
  );

  const publishSnapshot = useCallback((next: SyncSnapshot | null) => {
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  const { persist: persistSnapshot, retryFailed: retryFailedSnapshot } = useMemo(
    () => createLocalSnapshotPersistence(() => snapshotRef.current, setLocalSaveFailed),
    []
  );

  const updateSyncConfig = useCallback((next: SyncConfig) => {
    syncConfigRef.current = next;
    setSyncConfig(next);
    saveSyncConfig(next);
  }, []);

  const runSyncNow = useMemo(() => createSyncQueue(async (mode) => {
    const cfg = syncConfigRef.current;
    try {
      const result = await syncCurrentSnapshot(mode, {
        getSnapshot: () => snapshotRef.current,
        getConfig: () => syncConfigRef.current,
        publishSnapshot: async (merged) => {
          publishSnapshot(merged);
          await persistSnapshot(merged);
        },
        updateConfig: updateSyncConfig,
        deviceId,
      });
      if (!result) return;
      if (!result.ok) {
        if (mode === 'push') setSyncStatusText('云端暂离线，使用本地存储');
        return;
      }
      if (snapshotRef.current?.syncKey === cfg.syncKey) {
        setSyncStatusText(`已通过 ${result.channel} 实时同步`);
      }
    } catch {
      if (syncConfigRef.current === cfg) setSyncStatusText('同步未完成，请检查同步设置');
    }
  }, setIsSyncing), [deviceId, persistSnapshot, publishSnapshot, updateSyncConfig]);

  const clearSyncTimer = useCallback(() => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
  }, []);
  useEffect(() => clearSyncTimer, [clearSyncTimer]);

  const updateSnapshot = useCallback((update: (prev: SyncSnapshot) => SyncSnapshot) => {
    const prev = snapshotRef.current;
    if (!prev) return;
    const next = update(prev);
    if (next === prev) {
      void retryFailedSnapshot(next);
      return;
    }
    publishSnapshot(next);
    void persistSnapshot(next);
    clearSyncTimer();
    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null;
      void runSyncNow('push');
    }, 650);
  }, [clearSyncTimer, persistSnapshot, publishSnapshot, retryFailedSnapshot, runSyncNow]);

  const refreshServerHealth = useCallback(async (config: SyncConfig) => {
    const health = await checkServerHealth(config);
    const current = syncConfigRef.current;
    if (current.serverBaseUrl === config.serverBaseUrl && current.hubAccessToken === config.hubAccessToken) {
      setServerHealth(health);
    }
  }, []);

  // 2. 初始化本地快照并与服务器首次同步
  useEffect(() => {
    if (!corpus) return;
    let cancelled = false;
    const key = syncConfig.syncKey;
    (async () => {
      const local = await loadLocalSnapshot(key, corpus.seedFlashcards);
      if (cancelled || syncConfigRef.current.syncKey !== key) return;
      publishSnapshot(local);
      if (local.cursor?.articleNo) {
        setCurrentArticleNo(local.cursor.articleNo);
        expandTreeForArticle(local.cursor.articleNo);
      }
      void refreshServerHealth(syncConfigRef.current);
      await runSyncNow('push');
    })();
    return () => {
      cancelled = true;
    };
  }, [corpus, expandTreeForArticle, publishSnapshot, refreshServerHealth, runSyncNow, syncConfig.syncKey]);

  // 3. 订阅 SSE 毫秒级跨设备接力事件 + 页面唤醒自动拉取最新进度
  useEffect(() => {
    if (!corpus) return;
    const unsubscribe = subscribeLiveSyncEvents(syncConfig, deviceId, () => {
      if (syncConfigRef.current === syncConfig) void runSyncNow('pull');
    });
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && snapshotRef.current) {
        void runSyncNow('push');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [corpus, deviceId, syncConfig, runSyncNow]);

  // 切换阅读条文并更新跨端阅读游标 (reading_cursor)
  const navigateToArticle = useCallback(
    (articleNo: number, pushHistory: boolean = false) => {
      const clamped = Math.min(1260, Math.max(1, articleNo));
      const art = articlesByNo.get(clamped);
      if (!art) return;

      if (pushHistory && clamped !== currentArticleNo) {
        setArticleHistory((prev) => [...prev.slice(-15), currentArticleNo]);
      }
      setCurrentArticleNo(clamped);
      setActiveTab('read');
      setMobileTocOpen(false);
      expandTreeForArticle(clamped);
      window.scrollTo({ top: 0, behavior: 'smooth' });

      updateSnapshot((prev) => {
        const now = Date.now();
        const existingProg = prev.progress[clamped];
        const day = todayKey();
        const next: SyncSnapshot = {
          ...prev,
          cursor: {
            articleNo: clamped,
            bookId: art.bookId,
            chapterTitle: art.chapterTitle,
            summaryTitle: art.summaryTitle,
            activeTab: 'read',
            routeId: activeRouteId,
            deviceId,
            deviceName: syncConfig.deviceName,
            updatedAt: now,
          },
          progress: {
            ...prev.progress,
            [clamped]: {
              articleNo: clamped,
              status:
                existingProg?.status && existingProg.status !== 'unread'
                  ? existingProg.status
                  : 'studying',
              readCount: (existingProg?.readCount || 0) + 1,
              updatedAt: now,
            },
          },
          dailyStudyCount: {
            ...prev.dailyStudyCount,
            [day]: (prev.dailyStudyCount[day] || 0) + 1,
          },
        };
        return next;
      });
    },
    [articlesByNo, currentArticleNo, expandTreeForArticle, activeRouteId, deviceId, syncConfig.deviceName, updateSnapshot]
  );

  // 4. 全局快捷键：Cmd/Ctrl + K 唤醒指令面板，Alt + 左右方向键翻条（完整同步游标与目录）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        navigateToArticle(Math.max(1, currentArticleNo - 1), false);
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        navigateToArticle(Math.min(1260, currentArticleNo + 1), false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentArticleNo, navigateToArticle]);

  // 5. 首次加载或切条时，自动将左侧目录树中的当前条文滚动至可视区中央
  useEffect(() => {
    if (!corpus || activeTab !== 'read') return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(`toc-art-${currentArticleNo}`);
      el?.scrollIntoView({ block: 'nearest' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [corpus, currentArticleNo, expandedChapterId, activeTab, sidebarFilter]);

  const handlePopHistory = () => {
    if (articleHistory.length === 0) return;
    const last = articleHistory[articleHistory.length - 1];
    setArticleHistory((prev) => prev.slice(0, -1));
    navigateToArticle(last, false);
  };

  const handleOpenCompanionDoc = useCallback(
    (docId: string, itemId?: string) => {
      if (activeTab === 'read') {
        setReturnCivilArticleNo(currentArticleNo);
      }
      setSplitCompanion((prev) => ({ ...prev, open: false }));
      setSelectedCompanionDocId(docId);
      setHighlightCompanionItemId(itemId || null);
      setActiveTab('library');
      if (!itemId) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [activeTab, currentArticleNo]
  );

  const handleOpenSplitCompanion = useCallback((docId: string, itemId?: string) => {
    setSplitCompanion({
      open: true,
      docId,
      itemId: itemId || null,
    });
  }, []);

  const showTransientToast = useCallback((msg: string) => {
    setGlobalToast(msg);
    window.setTimeout(() => setGlobalToast(null), 2600);
  }, []);

  const handleToggleCompanionRead = (itemId: string) => {
    updateSnapshot((prev) => {
      const now = Date.now();
      const day = todayKey();
      const existing = { ...(prev.companionReadIds || {}) };
      const wasRead = (existing[itemId] || 0) > 0;
      // 采用正负时间戳墓碑（Tombstone LWW），避免取消打卡后被远端旧快照回弹覆盖
      existing[itemId] = wasRead ? -now : now;
      const next: SyncSnapshot = {
        ...prev,
        companionReadIds: existing,
        dailyStudyCount: {
          ...prev.dailyStudyCount,
          [day]: (prev.dailyStudyCount[day] || 0) + 1,
        },
      };
      return next;
    });
  };

  const handleChangeMastery = (articleNo: number, status: MasteryStatus) => {
    let autoCreated = false;
    updateSnapshot((prev) => {
      const now = Date.now();
      const day = todayKey();
      const cur = prev.progress[articleNo];
      const nextCards = { ...prev.flashcards };

      // 零摩擦自动制卡：标为「⭐ 办案重点」时，若卡池中尚无该条有效卡片，自动合成一张 FSRS 复习卡
      if (status === 'focus') {
        const hasCard = Object.values(nextCards).some(
          (c) => !c.deletedAt && c.articleNo === articleNo
        );
        const artObj = articlesByNo.get(articleNo);
        if (!hasCard && artObj) {
          const topInterps = (artObj.judicialInterpRefs || [])
            .slice(0, 2)
            .map((r) => companionItemsById.get(r.id))
            .filter((x): x is CompanionDocItem => !!x);
          const autoCard = buildAutoFlashcardForArticle(artObj, topInterps, now);
          nextCards[autoCard.id] = autoCard;
          autoCreated = true;
        }
      }

      const next: SyncSnapshot = {
        ...prev,
        progress: {
          ...prev.progress,
          [articleNo]: {
            articleNo,
            status,
            readCount: Math.max(1, cur?.readCount || 0),
            updatedAt: now,
          },
        },
        flashcards: nextCards,
        dailyStudyCount: {
          ...prev.dailyStudyCount,
          [day]: (prev.dailyStudyCount[day] || 0) + 1,
        },
      };
      return next;
    });

    if (autoCreated) {
      showTransientToast(`⭐ 已将第${articleNo}条标为办案重点，并自动合成 1 张 FSRS 复习闪卡！`);
    }
  };

  const handleAddHighlight = useCallback(
    (quote: string, color: HighlightColor, meta: SelectionContextMeta) => {
      updateSnapshot((prev) => {
        const now = Date.now();
        const day = todayKey();
        const id = `hl-${now}-${Math.random().toString(36).slice(2, 6)}`;
        const next: SyncSnapshot = {
          ...prev,
          highlights: {
            ...(prev.highlights || {}),
            [id]: {
              id,
              targetKind: meta.targetKind,
              articleNo: meta.articleNo,
              companionItemId: meta.companionItemId,
              companionTitle: meta.companionTitle,
              quote,
              color,
              createdAt: now,
              updatedAt: now,
              deletedAt: null,
            },
          },
          dailyStudyCount: {
            ...prev.dailyStudyCount,
            [day]: (prev.dailyStudyCount[day] || 0) + 1,
          },
        };
        return next;
      });
      showTransientToast('🖍️ 已添加荧光笔重点划线并跨端同步');
    },
    [updateSnapshot, showTransientToast]
  );

  const handleDeleteHighlight = useCallback(
    (highlightId: string) => {
      updateSnapshot((prev) => {
        if (!prev.highlights?.[highlightId]) return prev;
        const now = Date.now();
        const next: SyncSnapshot = {
          ...prev,
          highlights: {
            ...prev.highlights,
            [highlightId]: {
              ...prev.highlights[highlightId],
              updatedAt: now,
              deletedAt: now,
            },
          },
        };
        return next;
      });
    },
    [updateSnapshot]
  );

  const cartKeys = useMemo(
    () => new Set(citationCart.map((c) => c.key)),
    [citationCart]
  );

  const handleToggleCartItem = useCallback((item: CitationCartItem) => {
    setCitationCart((prev) =>
      prev.some((x) => x.key === item.key)
        ? prev.filter((x) => x.key !== item.key)
        : [...prev, item]
    );
  }, []);

  const handleAddBatchToCart = useCallback((items: CitationCartItem[]) => {
    setCitationCart((prev) => {
      const existing = new Set(prev.map((x) => x.key));
      const added = items.filter((it) => !existing.has(it.key));
      return [...prev, ...added];
    });
  }, []);

  const handleSaveNote = (
    articleNo: number,
    category: NoteCategory,
    title: string,
    content: string,
    sourceUrl?: string,
    existingId?: string
  ) => {
    updateSnapshot((prev) => saveNoteToSnapshot(prev, { articleNo, category, title, content, sourceUrl }, existingId));
  };

  const handleDeleteNote = (noteId: string) => {
    updateSnapshot((prev) => {
      if (!prev.notes[noteId]) return prev;
      const now = Date.now();
      const next: SyncSnapshot = {
        ...prev,
        notes: {
          ...prev.notes,
          [noteId]: {
            ...prev.notes[noteId],
            updatedAt: Math.max(now, prev.notes[noteId].updatedAt + 1),
            deletedAt: now,
          },
        },
      };
      return next;
    });
  };

  const handleCreateFlashcard = (
    articleNo: number,
    cardType: string,
    front: string,
    back: string
  ) => {
    updateSnapshot((prev) => {
      const now = Date.now();
      const id = `card-custom-${now}-${Math.random().toString(36).slice(2, 6)}`;
      const next: SyncSnapshot = {
        ...prev,
        flashcards: {
          ...prev.flashcards,
          [id]: {
            id,
            articleNo,
            cardType,
            front,
            back,
            stability: 0,
            difficulty: 5.0,
            reps: 0,
            lapses: 0,
            dueAt: 0,
            updatedAt: now,
            deletedAt: null,
          },
        },
      };
      return next;
    });
  };

  const handleReviewCard = (cardId: string, rating: FsrsRating) => {
    updateSnapshot((prev) => {
      if (!prev.flashcards[cardId]) return prev;
      const now = Date.now();
      const scheduled = scheduleFsrsCard(prev.flashcards[cardId], rating, now);
      const day = todayKey();
      const next: SyncSnapshot = {
        ...prev,
        flashcards: {
          ...prev.flashcards,
          [cardId]: scheduled,
        },
        dailyStudyCount: {
          ...prev.dailyStudyCount,
          [day]: (prev.dailyStudyCount[day] || 0) + 1,
        },
      };
      return next;
    });
  };

  const handleCompletePractice = (id: string, kind: 'sandbox' | 'clinic', score: number) => {
    updateSnapshot((prev) => {
      const now = Date.now();
      const cur = prev.practice[id];
      const day = todayKey();
      const next: SyncSnapshot = {
        ...prev,
        practice: {
          ...prev.practice,
          [id]: {
            id,
            kind,
            completed: true,
            score: Math.max(cur?.score || 0, score),
            attempts: (cur?.attempts || 0) + 1,
            updatedAt: now,
          },
        },
        dailyStudyCount: {
          ...prev.dailyStudyCount,
          [day]: (prev.dailyStudyCount[day] || 0) + 2,
        },
      };
      return next;
    });
  };

  const handleUpdateSyncConfig = async (nextCfg: SyncConfig) => {
    const cleaned = {
      ...nextCfg,
      syncKey: nextCfg.syncKey.trim() || syncConfigRef.current.syncKey,
      hubAccessToken: nextCfg.hubAccessToken.trim(),
    };
    const changedWorkspace = cleaned.syncKey !== syncConfigRef.current.syncKey;
    updateSyncConfig(cleaned);
    clearSyncTimer();
    if (changedWorkspace) {
      publishSnapshot(null);
      setLocalSaveFailed(false);
    } else {
      void refreshServerHealth(cleaned);
      await runSyncNow('push');
    }
  };

  const handleImportSnapshotJson = (incoming: SyncSnapshot) => {
    updateSnapshot((prev) => mergeImportedSnapshot(prev, incoming, deviceId));
  };

  if (loadError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-center">
        <div className="max-w-md space-y-2">
          <div className="text-rose-600 font-bold text-lg">法典知识库加载失败</div>
          <p className="text-xs text-slate-500">{loadError}</p>
        </div>
      </div>
    );
  }

  if (!corpus || !snapshot) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-canvas text-ink gap-3 px-6 text-center">
        <Scale className="w-9 h-9 text-accent" />
        <div className="text-sm font-statute font-semibold tracking-wide">
          正在装载《民法典》1,260 条及配套司解与单行法本地引擎…
        </div>
      </div>
    );
  }

  const currentArticle = articlesByNo.get(currentArticleNo) || corpus.articles[0];
  const activeRoute = activeRouteId
    ? corpus.thematicRoutes.find((r) => r.id === activeRouteId) || null
    : null;

  const allActiveNotes = Object.values(snapshot.notes).filter((n) => !n.deletedAt);
  const allActiveHighlights = Object.values(snapshot.highlights || {}).filter(
    (h) => !h.deletedAt
  );
  const currentArticleNotes = allActiveNotes
    .filter((n) => n.articleNo === currentArticle.articleNo)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const dueCardCount = getDueCards(allActiveFlashcards, dueNow).length;

  // 判断是否需要展示跨设备无缝接力提示横幅
  const peerCursor = snapshot.remotePeerCursor;
  const showPeerHandoff =
    peerCursor &&
    peerCursor.deviceId !== deviceId &&
    peerCursor.articleNo !== currentArticleNo &&
    peerCursor.updatedAt > dismissedPeerTs;

  // 渲染目录侧边栏内容（桌面常驻左栏 + 手机抽屉共用）
  const renderTocSidebar = () => (
    <div className="flex flex-col h-full bg-surface border-r border-line">
      <div className="p-3 border-b border-line space-y-2">
        <button
          onClick={() => {
            setMobileTocOpen(false);
            setDailyModalOpen(true);
          }}
          className="w-full px-3 py-2 rounded-lg bg-accent-soft hover:opacity-90 border border-accent/25 text-accent text-xs font-semibold flex items-center justify-between transition"
        >
          <span className="inline-flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 shrink-0" /> 今日 15 分钟研习
          </span>
          <span className="tabular-nums">{dueCardCount > 0 ? `${dueCardCount}卡 →` : '开始 →'}</span>
        </button>

        <button
          onClick={() => {
            setMobileTocOpen(false);
            setActiveTab('library');
          }}
          className="w-full px-3 py-2 rounded-lg bg-surface-alt hover:bg-accent-soft/60 border border-line text-ink text-xs font-medium flex items-center justify-between transition"
        >
          <span className="inline-flex items-center gap-1.5 truncate">
            <Library className="w-3.5 h-3.5 text-muted shrink-0" /> 司解与单行法 ({corpus.companionDocs.length}部)
          </span>
          <span className="text-muted tabular-nums shrink-0">{corpus.stats.companionItemCount}条</span>
        </button>

        <div className="flex items-center justify-between pt-1">
          <span className="text-[11px] font-semibold text-muted tracking-wider">
            《民法典》七编目录
          </span>
          <span className="text-[11px] text-muted tabular-nums">
            {Object.values(snapshot.progress).filter((p) => p.status !== 'unread').length}/1260
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-xl text-[11px] font-medium">
          {[
            { id: 'all', label: '全本目录' },
            { id: 's', label: '🔥 S级核心' },
            { id: 'focus', label: '⭐ 重点标星' },
          ].map((f) => (
            <button
              key={f.id}
              onClick={() => setSidebarFilter(f.id as typeof sidebarFilter)}
              className={`py-1 rounded-lg transition ${
                sidebarFilter === f.id
                  ? 'bg-slate-900 text-amber-300 font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {sidebarFilter !== 'all' ? (
          // 筛选视图：直接列出全部 S 级或标星重点条文
          <div className="space-y-1">
            {corpus.articles
              .filter((a) =>
                sidebarFilter === 's'
                  ? a.importanceTier === 'S'
                  : snapshot.progress[a.articleNo]?.status === 'focus'
              )
              .map((a) => {
                const st = snapshot.progress[a.articleNo]?.status;
                return (
                  <button
                    id={`toc-art-${a.articleNo}`}
                    key={a.articleNo}
                    onClick={() => {
                      setActiveRouteId(null);
                      navigateToArticle(a.articleNo, true);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition ${
                      a.articleNo === currentArticleNo
                        ? 'bg-slate-900 text-amber-300 font-semibold'
                        : 'hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    <span className="truncate">
                      第{a.articleNo}条 · {a.summaryTitle}
                    </span>
                    {st === 'mastered' && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    )}
                  </button>
                );
              })}
          </div>
        ) : (
          // 七编 -> 章 -> 章内条文三级树
          corpus.books.map((book) => {
            const isBookOpen = expandedBookId === book.bookId;
            return (
              <div key={book.bookId} className="rounded-xl overflow-hidden">
                <button
                  onClick={() =>
                    setExpandedBookId(isBookOpen ? '' : book.bookId)
                  }
                  className={`w-full px-3 py-2.5 text-left text-xs font-bold flex items-center justify-between transition rounded-xl ${
                    isBookOpen
                      ? 'bg-slate-100 text-slate-900'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span>{book.bookTitle}</span>
                  <span className="flex items-center gap-1 text-[11px] font-normal text-slate-400">
                    {book.startArticle}-{book.endArticle}
                    {isBookOpen ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </span>
                </button>

                {isBookOpen && (
                  <div className="pl-2 pr-1 py-1 space-y-1">
                    {book.chapters.map((chap) => {
                      const isChapOpen = expandedChapterId === chap.id;
                      return (
                        <div key={chap.id}>
                          <button
                            onClick={() =>
                              setExpandedChapterId(isChapOpen ? '' : chap.id)
                            }
                            className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between gap-1 transition ${
                              isChapOpen
                                ? 'bg-amber-50 text-amber-950 font-semibold'
                                : 'text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            <span className="truncate">
                              {chap.partTitle ? `${chap.partTitle.replace(/^第.分编\s*/, '')}·` : ''}
                              {chap.chapterTitle}
                            </span>
                            <span className="text-[10px] text-slate-400 shrink-0">
                              {chap.startArticle}-{chap.endArticle}
                            </span>
                          </button>

                          {isChapOpen && (
                            <div className="pl-2.5 py-1 space-y-0.5 border-l border-slate-200 ml-2 mt-0.5">
                              {corpus.articles
                                .slice(chap.startArticle - 1, chap.endArticle)
                                .map((art) => {
                                  const st = snapshot.progress[art.articleNo]?.status;
                                  const isActive =
                                    art.articleNo === currentArticleNo &&
                                    activeTab === 'read';
                                  return (
                                    <button
                                      id={`toc-art-${art.articleNo}`}
                                      key={art.articleNo}
                                      onClick={() => {
                                        setActiveRouteId(null);
                                        navigateToArticle(art.articleNo, false);
                                      }}
                                      className={`w-full text-left px-2 py-1.5 rounded-lg text-[11px] flex items-center justify-between gap-1.5 transition ${
                                        isActive
                                          ? 'bg-accent-soft text-accent border-l-2 border-accent font-semibold'
                                          : 'text-muted hover:bg-surface-alt hover:text-ink border-l-2 border-transparent'
                                      }`}
                                    >
                                      <span className="truncate">
                                        <strong className="mr-1">{art.articleNo}.</strong>
                                        {art.summaryTitle}
                                      </span>
                                      <span className="shrink-0 flex items-center gap-0.5">
                                        {st === 'mastered' && (
                                          <span className="w-2 h-2 rounded-full bg-emerald-500" />
                                        )}
                                        {st === 'focus' && (
                                          <span className="w-2 h-2 rounded-full bg-amber-500" />
                                        )}
                                        {st === 'studying' && (
                                          <span className="w-2 h-2 rounded-full bg-sky-400" />
                                        )}
                                      </span>
                                    </button>
                                  );
                                })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col bg-canvas text-ink">
      {/* 顶部案头书全局导航栏（纸墨/墨夜自适应，取消黑金压迫感） */}
      <header className="sticky top-0 z-30 bg-surface/95 backdrop-blur-xs text-ink border-b border-line">
        <div className="max-w-[1520px] mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileTocOpen(true)}
              aria-label="打开法典目录"
              className="lg:hidden min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-ink hover:bg-surface-alt shrink-0"
              title="打开法典目录"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('read')}
              className="flex items-center gap-2 min-w-0 text-left rounded-lg px-1 py-1"
            >
              <span className="w-7 h-7 rounded-md bg-accent text-on-accent flex items-center justify-center shrink-0 font-statute text-xs font-bold tracking-tight">
                典
              </span>
              <span className="font-statute font-bold text-[15px] sm:text-base tracking-tight text-ink truncate">
                <span className="sm:hidden">民法典研习</span>
                <span className="hidden sm:inline">民法典实务研习手册</span>
              </span>
            </button>

            {/* 桌面端书签式导航 */}
            <nav
              aria-label="主导航"
              className="hidden lg:flex items-center gap-0.5 xl:gap-1 ml-3 h-14 shrink-0"
            >
              {[
                { id: 'read', label: '精读', icon: BookOpen },
                {
                  id: 'library',
                  label: `司解关联法 (${corpus.companionDocs.length})`,
                  icon: Library,
                },
                { id: 'routes', label: '专题', icon: GitBranch },
                {
                  id: 'arena',
                  label: `训练速算${dueCardCount > 0 ? ` (${dueCardCount})` : ''}`,
                  icon: BrainCircuit,
                },
                {
                  id: 'notes',
                  label: `笔记${
                    allActiveNotes.length + allActiveHighlights.length > 0
                      ? ` (${allActiveNotes.length + allActiveHighlights.length})`
                      : ''
                  }`,
                  icon: BookMarked,
                },
                { id: 'sync', label: '同步备份', icon: CloudCog },
              ].map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id as typeof activeTab)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative h-14 px-2.5 xl:px-3 text-[13px] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition ${
                      active
                        ? 'text-accent font-semibold'
                        : 'text-muted hover:text-ink font-medium'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="tabular-nums">{item.label}</span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 inset-x-2 h-[2px] bg-accent rounded-full"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* 右侧：检索 + AI + 外观/同步设置菜单 */}
          <div className="flex items-center gap-1.5 shrink-0 relative">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="全局检索法条与笔记"
              className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-canvas hover:bg-surface-alt border border-line text-xs text-muted hover:text-ink whitespace-nowrap shrink-0 transition"
            >
              <Search className="w-3.5 h-3.5 text-accent shrink-0" />
              <span className="hidden xl:inline">检索法条 / 笔记</span>
              <span className="hidden sm:inline xl:hidden">检索</span>
              <kbd className="hidden md:inline-block ml-0.5 px-1.5 py-0.5 text-[10px] rounded bg-surface text-muted border border-line font-mono">
                {isMac ? '⌘K' : 'Ctrl K'}
              </kbd>
            </button>

            {asOfDate !== todayIso && (
              <button
                type="button"
                onClick={() => setAsOfDate(todayIso)}
                className="hidden md:inline-flex min-h-[40px] items-center gap-1 px-2 py-1 rounded-lg bg-amber-100/90 hover:bg-amber-200 border border-amber-300 text-amber-950 text-[11px] font-semibold tabular-nums whitespace-nowrap shrink-0 transition"
                title="当前全局效力查询基准日非今日（点击恢复今日；基准日仅供版本筛选，不代表个案当然适用）"
              >
                <span>基准日 {asOfDate}</span>
                <span aria-hidden="true">×</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (activeTab === 'library') {
                  const doc = companionDocsById.get(selectedCompanionDocId);
                  const currentItem =
                    (highlightCompanionItemId &&
                      companionItemsById.get(highlightCompanionItemId)) ||
                    doc?.items[0];
                  if (currentItem) {
                    setAiTarget({ kind: 'companion', item: currentItem });
                    setAiDrawerOpen(true);
                    return;
                  }
                }
                setAiTarget({ kind: 'civil', article: currentArticle });
                setAiDrawerOpen(true);
              }}
              className="hidden sm:inline-flex min-h-[40px] items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg bg-surface-alt hover:bg-accent-soft border border-line hover:border-accent/40 text-ink hover:text-accent text-xs font-semibold whitespace-nowrap shrink-0 transition"
              title="呼出 AI 实务问答抽屉（默认仅发公开法源，个人笔记不外发）"
            >
              <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" />
              <span>AI 问答</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsMenuOpen((v) => !v)}
              aria-label="外观主题与更多设置"
              aria-expanded={settingsMenuOpen}
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg border border-line bg-surface hover:bg-surface-alt text-muted hover:text-ink transition"
              title="外观主题、离线状态与同步设置"
            >
              <Settings className="w-4 h-4" />
            </button>

            {settingsMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setSettingsMenuOpen(false)}
                />
                <div
                  role="menu"
                  className="desk-search-enter absolute right-0 top-12 z-50 w-72 rounded-xl bg-surface border border-line shadow-desk p-3.5 space-y-3 text-xs"
                >
                  <div>
                    <div className="text-[11px] font-semibold text-muted mb-1.5">
                      案头外观（系统 / 纸面 / 墨夜）
                    </div>
                    <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-canvas border border-line">
                      {(
                        [
                          { id: 'system', label: '系统', icon: Monitor },
                          { id: 'light', label: '纸面', icon: Sun },
                          { id: 'dark', label: '墨夜', icon: Moon },
                        ] as const
                      ).map((opt) => {
                        const Icon = opt.icon;
                        const active = themePref === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setThemePref(opt.id);
                              saveThemePreference(opt.id);
                            }}
                            className={`py-1.5 rounded-md inline-flex items-center justify-center gap-1 font-semibold transition ${
                              active
                                ? 'bg-accent text-on-accent'
                                : 'text-muted hover:text-ink hover:bg-surface'
                            }`}
                          >
                            <Icon className="w-3 h-3" />
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="border-t border-line pt-2 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-muted">缓存状态</span>
                      <span className="font-semibold text-ink">{pwaState.shortLabel}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-muted">同步状态</span>
                      <span
                        title={syncStatusText}
                        className="inline-flex items-center gap-1 text-good font-medium truncate max-w-[185px]"
                      >
                        <RefreshCw
                          className={`w-3 h-3 shrink-0 ${isSyncing ? 'animate-spin' : ''}`}
                        />
                        {syncStatusText}
                      </span>
                    </div>
                  </div>

                  <div className="border-t border-line pt-2 flex flex-col gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsMenuOpen(false);
                        setDailyModalOpen(true);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-surface-alt text-ink font-medium inline-flex items-center gap-2"
                    >
                      <Flame className="w-3.5 h-3.5 text-accent" /> 今日 15 分钟研习闭环
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsMenuOpen(false);
                        setAiTarget({ kind: 'civil', article: currentArticle });
                        setAiDrawerOpen(true);
                      }}
                      className="sm:hidden w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-surface-alt text-ink font-medium inline-flex items-center gap-2"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-accent" /> AI 实务问答抽屉
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsMenuOpen(false);
                        setActiveTab('sync');
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-surface-alt text-ink font-medium inline-flex items-center gap-2"
                    >
                      <CloudCog className="w-3.5 h-3.5 text-muted" /> 同步、备份与离线设置
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {asOfDate !== todayIso && (
          <div className="md:hidden bg-amber-100 border-t border-amber-300/80 text-amber-950 px-3 py-1.5 text-[11px] font-medium flex items-center justify-between gap-2">
            <span className="truncate tabular-nums">
              效力基准日：<strong>{asOfDate}</strong>（仅供版本筛选）
            </span>
            <button
              type="button"
              onClick={() => setAsOfDate(todayIso)}
              className="px-2 py-0.5 rounded bg-amber-900 text-white font-semibold shrink-0"
            >
              恢复今日
            </button>
          </div>
        )}

        {localSaveFailed && (
          <div role="alert" className="bg-amber-400 text-slate-950 px-4 py-2 text-xs font-medium">
            本地保存失败，请先不要关闭页面。
            <button onClick={() => setActiveTab('sync')} className="font-bold underline">
              前往同步与进度导出 JSON 备份
            </button>
          </div>
        )}

        {/* 跨设备无缝接力提示横幅（当检测到手机/另一台电脑刚读到新章节时自动弹出） */}
        {showPeerHandoff && peerCursor && (
          <div className="bg-amber-400 text-slate-950 px-4 py-2 text-xs font-medium">
            <div className="max-w-[1600px] mx-auto flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>
                  跨端接力：你在 <strong>{peerCursor.deviceName}</strong> 最近研习至{' '}
                  <strong>
                    第{peerCursor.articleNo}条【{peerCursor.summaryTitle}】
                  </strong>
                  （{peerCursor.chapterTitle}）
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setDismissedPeerTs(peerCursor.updatedAt);
                    if (peerCursor.routeId) setActiveRouteId(peerCursor.routeId);
                    navigateToArticle(peerCursor.articleNo, true);
                  }}
                  className="px-3 py-1 rounded-lg bg-slate-950 text-amber-300 font-bold hover:bg-slate-800 inline-flex items-center gap-1"
                >
                  一键接续阅读 <ArrowRight className="w-3 h-3" />
                </button>
                <button
                  onClick={() => setDismissedPeerTs(peerCursor.updatedAt)}
                  className="p-1 text-slate-800 hover:text-slate-950"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* 主体工作区布局 */}
      <div
        className={`flex-1 w-full mx-auto flex min-w-0 ${
          splitCompanion.open && activeTab === 'read' && companionDocsById.has(splitCompanion.docId)
            ? 'max-w-[1680px]'
            : 'max-w-[1520px]'
        }`}
      >
        {/* 桌面端左侧常驻法典章节目录树（仅在精读模式下展示；lg 窄桌面对读时暂让位给并排双栏） */}
        {activeTab === 'read' && (
          <aside
            className={`${
              splitCompanion.open && companionDocsById.has(splitCompanion.docId)
                ? 'hidden xl:block w-60 2xl:w-[264px]'
                : 'hidden lg:block w-60 xl:w-[264px]'
            } shrink-0 sticky top-14 h-[calc(100vh-3.5rem)]`}
          >
            {renderTocSidebar()}
          </aside>
        )}

        {/* 移动端抽屉式目录 */}
        {mobileTocOpen && (
          <div
            className="fixed inset-0 z-50 lg:hidden flex"
            style={{ backgroundColor: 'var(--backdrop-scrim)' }}
            onClick={() => setMobileTocOpen(false)}
          >
            <div
              className="w-80 max-w-[85vw] h-full bg-surface shadow-desk flex flex-col border-r border-line"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-4 py-3 bg-surface border-b border-line text-ink">
                <span className="font-statute font-bold text-sm">《民法典》全本目录</span>
                <button
                  type="button"
                  aria-label="关闭目录"
                  onClick={() => setMobileTocOpen(false)}
                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg hover:bg-surface-alt"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 overflow-hidden">{renderTocSidebar()}</div>
            </div>
          </div>
        )}

        {/* 右侧动态主内容区 */}
        <main
          className={`flex-1 min-w-0 px-4 py-4 pb-24 sm:px-6 sm:py-6 sm:pb-24 ${
            splitCompanion.open &&
            activeTab === 'read' &&
            companionDocsById.has(splitCompanion.docId)
              ? 'lg:px-5 lg:py-6 xl:px-6 lg:pb-10'
              : 'lg:px-8 lg:py-7 lg:pb-10'
          }`}
        >
          {activeTab === 'read' && (
            <ArticleStudyPane
              article={currentArticle}
              splitCompanionOpen={
                splitCompanion.open && companionDocsById.has(splitCompanion.docId)
              }
              articlesByNo={articlesByNo}
              companionItemsById={companionItemsById}
              companionDocsById={companionDocsById}
              asOfDate={asOfDate}
              allCases={corpus.cases}
              mastery={snapshot.progress[currentArticle.articleNo]?.status || 'unread'}
              notes={currentArticleNotes}
              allActiveNotes={allActiveNotes}
              highlights={allActiveHighlights}
              cartKeys={cartKeys}
              quoteInject={quoteInject}
              focusCaseRequest={focusCaseRequest}
              activeRoute={activeRoute}
              historyBackArticleNo={
                articleHistory.length > 0
                  ? articleHistory[articleHistory.length - 1]
                  : null
              }
              onSelectArticle={navigateToArticle}
              onOpenCompanionDoc={handleOpenCompanionDoc}
              onOpenSplitCompanion={handleOpenSplitCompanion}
              onToggleCartItem={handleToggleCartItem}
              onDeleteHighlight={handleDeleteHighlight}
              onPopHistory={handlePopHistory}
              onExitRoute={() => setActiveRouteId(null)}
              onChangeMastery={handleChangeMastery}
              onSaveNote={handleSaveNote}
              onDeleteNote={handleDeleteNote}
              onCreateFlashcard={handleCreateFlashcard}
              onAskAiArticle={(art) => {
                setAiTarget({ kind: 'civil', article: art });
                setAiDrawerOpen(true);
              }}
              onAskAiCompanionItem={(item) => {
                setAiTarget({ kind: 'companion', item });
                setAiDrawerOpen(true);
              }}
            />
          )}

          {activeTab === 'library' && (
            <CompanionLibraryView
              docs={corpus.companionDocs}
              selectedDocId={selectedCompanionDocId}
              highlightItemId={highlightCompanionItemId}
              asOfDate={asOfDate}
              onChangeAsOfDate={setAsOfDate}
              companionReadIds={snapshot.companionReadIds || {}}
              articlesByNo={articlesByNo}
              returnCivilArticle={
                returnCivilArticleNo ? articlesByNo.get(returnCivilArticleNo) || null : null
              }
              cartKeys={cartKeys}
              highlights={allActiveHighlights}
              onSelectDoc={(docId) => {
                setSelectedCompanionDocId(docId);
                setHighlightCompanionItemId(null);
              }}
              onToggleReadItem={handleToggleCompanionRead}
              onJumpCivilArticle={(no) => navigateToArticle(no, true)}
              onReturnCivil={() => {
                if (returnCivilArticleNo) {
                  const targetNo = returnCivilArticleNo;
                  setReturnCivilArticleNo(null);
                  navigateToArticle(targetNo, false);
                }
              }}
              onAskAiItem={(item) => {
                setAiTarget({ kind: 'companion', item });
                setAiDrawerOpen(true);
              }}
              onToggleCartItem={handleToggleCartItem}
            />
          )}

          {activeTab === 'routes' && (
            <ThematicRoutesView
              routes={corpus.thematicRoutes}
              articlesByNo={articlesByNo}
              progress={snapshot.progress}
              onStartRouteStep={(routeId, articleNo) => {
                setActiveRouteId(routeId || null);
                navigateToArticle(articleNo, true);
              }}
              onAddBatchToCart={(batch) => {
                handleAddBatchToCart(batch);
                showTransientToast(`⚖️ 已将专题 ${batch.length} 条关联法源收入办案引文篮！`);
              }}
            />
          )}

          {activeTab === 'arena' && (
            <PracticeArenaView
              sandboxes={corpus.claimSandboxes}
              clinics={corpus.redlineClinics}
              cases={corpus.cases}
              flashcards={snapshot.flashcards}
              practiceRecords={snapshot.practice}
              articlesByNo={articlesByNo}
              onJumpArticle={(no) => navigateToArticle(no, true)}
              onCompletePractice={handleCompletePractice}
              onReviewCard={handleReviewCard}
              onCreateCustomCard={handleCreateFlashcard}
            />
          )}

          {activeTab === 'notes' && (
            <NotebookHubView
              snapshot={snapshot}
              articlesByNo={articlesByNo}
              onJumpCivilArticle={(no) => navigateToArticle(no, true)}
              onJumpCompanion={(docId, itemId) => handleOpenCompanionDoc(docId, itemId)}
              onDeleteNote={handleDeleteNote}
              onDeleteHighlight={handleDeleteHighlight}
              onOpenSyncTab={() => setActiveTab('sync')}
            />
          )}

          {activeTab === 'sync' && (
            <SyncAndProgressView
              books={corpus.books}
              articlesByNo={articlesByNo}
              snapshot={snapshot}
              config={syncConfig}
              serverHealth={serverHealth}
              syncStatusText={syncStatusText}
              isSyncing={isSyncing}
              onUpdateConfig={handleUpdateSyncConfig}
              onManualSync={() => runSyncNow('push')}
              onImportSnapshotJson={handleImportSnapshotJson}
              onSelectBookStart={(no) => {
                setActiveRouteId(null);
                navigateToArticle(no, true);
              }}
            />
          )}
        </main>

        {/* 主法条 ↔ 司法解释左右同屏对照面板（桌面端 sticky 并排占位不遮挡原文，小屏抽屉浮层） */}
        <CompanionSplitDrawer
          open={splitCompanion.open && activeTab === 'read'}
          doc={companionDocsById.get(splitCompanion.docId) || null}
          highlightItemId={splitCompanion.itemId}
          asOfDate={asOfDate}
          anchorCivilArticle={currentArticle}
          companionReadIds={snapshot.companionReadIds || {}}
          articlesByNo={articlesByNo}
          cartKeys={cartKeys}
          onClose={() => setSplitCompanion((prev) => ({ ...prev, open: false }))}
          onOpenFullLibrary={handleOpenCompanionDoc}
          onToggleReadItem={handleToggleCompanionRead}
          onJumpCivilArticle={(no) => navigateToArticle(no, true)}
          onAskAiItem={(item) => {
            setAiTarget({ kind: 'companion', item });
            setAiDrawerOpen(true);
          }}
          onToggleCartItem={handleToggleCartItem}
        />
      </div>

      {/* 手机端底部 5 栏书签导航（>=44px 触控目标 + 安全区适配） */}
      <nav
        aria-label="移动端底部导航"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-surface/95 backdrop-blur-xs border-t border-line pb-safe"
      >
        <div className="grid grid-cols-5 min-h-[56px]">
          {[
            { id: 'read', label: '精读', icon: BookOpen },
            { id: 'library', label: '法规库', icon: Library },
            { id: 'routes', label: '专题', icon: GitBranch },
            {
              id: 'arena',
              label: '训练速算',
              icon: BrainCircuit,
              badge: dueCardCount > 0 ? dueCardCount : undefined,
            },
            { id: 'notes', label: '笔记', icon: BookMarked },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.id as typeof activeTab)}
                className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] transition ${
                  active ? 'text-accent font-semibold' : 'text-muted'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-4 h-[2px] bg-accent rounded-full"
                  />
                )}
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
                {item.badge && (
                  <span className="absolute top-1 left-1/2 translate-x-1.5 px-1.5 rounded-full bg-accent text-on-accent text-[9px] font-bold leading-tight tabular-nums">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* 极速指令检索面板 */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        corpus={corpus}
        notes={snapshot.notes}
        asOfDate={asOfDate}
        onSelectArticle={(no) => navigateToArticle(no, true)}
        onSelectCompanionItem={(docId, itemId) =>
          handleOpenCompanionDoc(docId, itemId)
        }
      />

      {/* AI 民法实务导师抽屉 */}
      <AiTutorDrawer
        open={aiDrawerOpen}
        target={aiTarget}
        asOfDate={asOfDate}
        prefillPrompt={aiPrefillPrompt}
        hub={syncConfig}
        articlesByNo={articlesByNo}
        companionItemsById={companionItemsById}
        allActiveNotes={allActiveNotes}
        onClose={() => setAiDrawerOpen(false)}
        onJumpCivilArticle={(no, caseId) => {
          setAiDrawerOpen(false);
          navigateToArticle(no, true);
          if (caseId) {
            setFocusCaseRequest({ id: `${caseId}-${Date.now()}`, caseId });
          }
        }}
        onOpenCompanionDoc={(docId, itemId) => {
          setAiDrawerOpen(false);
          handleOpenCompanionDoc(docId, itemId);
        }}
        onSaveAiToNote={(articleNo, category, title, content) =>
          handleSaveNote(articleNo, category, title, content)
        }
      />

      {/* 划词即弹荧光笔高亮 / 问 AI / 摘录批注浮窗 */}
      <TextSelectionPopover
        onAddHighlight={handleAddHighlight}
        onAskAiSelection={(quote, meta) => {
          if (meta.targetKind === 'companion' && meta.companionItemId) {
            const compItem = companionItemsById.get(meta.companionItemId);
            if (compItem) setAiTarget({ kind: 'companion', item: compItem });
          } else {
            const cArt = articlesByNo.get(meta.articleNo) || currentArticle;
            setAiTarget({ kind: 'civil', article: cArt });
          }
          setAiPrefillPrompt({
            id: `sel-${Date.now()}`,
            text: `请重点针对法条原文中「${quote}」这一关键表述，结合最高法配套司法解释与审判实践，深入解析其认定标准、举证责任分配及常见抗辩争议焦点。`,
          });
          setAiDrawerOpen(true);
        }}
        onQuoteToNote={(quote, meta) => {
          if (activeTab !== 'read' || meta.articleNo !== currentArticleNo) {
            navigateToArticle(meta.articleNo, true);
          }
          window.setTimeout(() => {
            setQuoteInject({ id: `q-${Date.now()}`, quote });
          }, 90);
        }}
      />

      {/* 办案多条文组合引文篮（有选入法条时浮现于右下角） */}
      <CitationCartDrawer
        items={citationCart}
        hub={syncConfig}
        onOpenNotionSettings={() => setActiveTab('sync')}
        onRemove={(key) => setCitationCart((prev) => prev.filter((x) => x.key !== key))}
        onMove={(idx, dir) =>
          setCitationCart((prev) => {
            const next = [...prev];
            const swapIdx = idx + dir;
            if (swapIdx < 0 || swapIdx >= next.length) return prev;
            [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
            return next;
          })
        }
        onClear={() => setCitationCart([])}
        onJumpCivil={(no) => navigateToArticle(no, true)}
        onJumpCompanion={(docId, itemId) => handleOpenCompanionDoc(docId, itemId)}
        onDraftWithAi={(combinedPrompt, anchorNo) => {
          const anchorArt = articlesByNo.get(anchorNo) || currentArticle;
          setAiTarget({ kind: 'civil', article: anchorArt });
          setAiPrefillPrompt({ id: `cart-${Date.now()}`, text: combinedPrompt });
          setAiDrawerOpen(true);
        }}
      />

      {/* 每日 15 分钟主动研习闭环弹窗 */}
      <DailyStudyModal
        open={dailyModalOpen}
        articles={corpus.articles}
        progress={snapshot.progress}
        flashcards={snapshot.flashcards}
        sandboxes={corpus.claimSandboxes}
        practiceRecords={snapshot.practice}
        onClose={() => setDailyModalOpen(false)}
        onReviewCard={handleReviewCard}
        onMarkMastery={handleChangeMastery}
        onJumpToArticle={(no) => navigateToArticle(no, true)}
        onJumpToArenaSandbox={() => setActiveTab('arena')}
      />

      {pwaState.updateAvailable && !pwaState.updateDismissed && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-6 right-4 z-50 max-w-sm rounded-xl bg-slate-900 text-white border border-amber-400/50 px-3.5 py-2.5 shadow-xl flex items-center justify-between gap-3 text-xs"
        >
          <div className="min-w-0">
            <div className="font-bold text-amber-300">发现新版本已就绪</div>
            <div className="text-slate-300 text-[11px] mt-0.5">
              在办笔记已本地保存，不会自动刷新打断。
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={dismissPwaUpdate}
              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium"
            >
              稍后
            </button>
            <button
              type="button"
              disabled={pwaState.applyingUpdate}
              onClick={applyPendingPwaUpdate}
              className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold disabled:opacity-50"
            >
              {pwaState.applyingUpdate ? '切换中…' : '立即更新'}
            </button>
          </div>
        </div>
      )}

      {globalToast && (
        <div className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-slate-950 text-amber-300 border border-amber-400/40 text-xs font-bold shadow-xl whitespace-nowrap">
          {globalToast}
        </div>
      )}
    </div>
  );
};
