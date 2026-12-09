export interface ArticleParagraph {
  text: string;
  isSubItem: boolean;
  hasProviso: boolean;
}

export interface DeepPracticeGuide {
  litigationPlaintiffElements: string[];
  litigationDefensePoints: string[];
  nonLitigationRedlines: string[];
  legislativeEvolution: string;
}

export interface CompanionDocItem {
  id: string;
  docId: string;
  familyId?: string;
  versionLabel?: string;
  effectiveFrom?: string | null;
  effectiveUntil?: string | null;
  isRepealed?: boolean;
  groupKind: 'interp' | 'law' | 'proc';
  shortTitle: string;
  fullTitle?: string;
  docNo: string;
  officialUrl?: string;
  articleLabel: string;
  itemNo: number;
  sectionTitle: string;
  content: string;
  linkedArticles: number[];
  explicitArticles?: number[];
  hasExplicitCite?: boolean;
  isExplicitCite: boolean;
}

export type MountedJudicialInterp = CompanionDocItem;

export interface CompanionDocSection {
  title: string;
  startSeq: number;
  count: number;
}

export interface CompanionLegalDoc {
  docId: string;
  familyId?: string;
  versionId?: string;
  versionLabel?: string;
  publishedOn?: string;
  /** 生效起始日 YYYY-MM-DD（含当日）；缺失时前端一律判定为 unknown，绝不推定现行有效 */
  effectiveFrom?: string | null;
  /** 失效/替代日 YYYY-MM-DD（半开区间上界，不含当日：[effectiveFrom, effectiveUntil)） */
  effectiveUntil?: string | null;
  effectiveInterval?: 'half_open_end';
  revisionNote?: string;
  isRepealed?: boolean;
  category: string;
  groupKind: 'interp' | 'law' | 'proc';
  shortTitle: string;
  fullTitle: string;
  docNo: string;
  officialUrl: string;
  relatedBooks: string[];
  overview: string;
  defaultCivilArticle: number;
  itemCount: number;
  sections: CompanionDocSection[];
  items: CompanionDocItem[];
}

export interface MountedCaseBrief {
  id: string;
  source: string;
  title: string;
  holdingGist: string;
  isTeachingExample?: boolean;
}

export interface StatuteArticle {
  articleNo: number;
  articleLabel: string;
  bookId: string;
  bookTitle: string;
  partTitle: string;
  chapterTitle: string;
  sectionTitle: string;
  summaryTitle: string;
  fullText: string;
  paragraphs: ArticleParagraph[];
  normCategory: string;
  importanceTier: 'S' | 'A' | 'B';
  hasProviso: boolean;
  isDefaultRule: boolean;
  hasGoodFaith: boolean;
  timeLimits: string[];
  autoLitigationTips: string[];
  autoNonLitigationTips: string[];
  cites: number[];
  citedBy: number[];
  deepGuide?: DeepPracticeGuide | null;
  judicialInterpRefs: { id: string; isExplicitCite: boolean }[];
  sisterLawRefs: string[];
  chapterCompanionDocIds: string[];
  cases: MountedCaseBrief[];
}

export interface ChapterMeta {
  id: string;
  partTitle: string;
  chapterTitle: string;
  startArticle: number;
  endArticle: number;
  articleCount: number;
}

export interface BookMeta {
  bookId: string;
  bookTitle: string;
  startArticle: number;
  endArticle: number;
  articleCount: number;
  chapters: ChapterMeta[];
}

export interface JudicialInterpItem {
  id: string;
  interpId: string;
  shortTitle: string;
  docNo: string;
  articleLabel: string;
  itemNo: number;
  sectionTitle: string;
  content: string;
  linkedArticles: number[];
  isExplicitCite: boolean;
}

export interface JudicialInterpDoc {
  interpId: string;
  shortTitle: string;
  fullTitle: string;
  docNo: string;
  itemCount: number;
  items: JudicialInterpItem[];
}

export interface AuthoritativeCase {
  id: string;
  source: string;
  title: string;
  facts: string;
  holdingGist: string;
  analysis: string;
  linkedArticles: number[];
  isTeachingExample?: boolean;
  verifyUrl?: string;
  secondaryUrl?: string;
  verifyLabel?: string;
  verifyQuery?: string;
}

export interface ThematicRouteStep {
  articleNo: number;
  role: string;
  note: string;
}

export interface ThematicRoute {
  id: string;
  title: string;
  tag: string;
  summary: string;
  scenarioHint: string;
  steps: ThematicRouteStep[];
}

export interface SandboxOption {
  articleNo: number;
  label: string;
  isCorrect: boolean;
}

export interface ClaimSandboxCase {
  id: string;
  title: string;
  category: string;
  difficulty: string;
  facts: string;
  claimOptions: SandboxOption[];
  defenseOptions: SandboxOption[];
  conclusionQuestion: string;
  conclusionChoices: string[];
  correctConclusionIndex: number;
  reviewAnalysis: string;
}

export interface ContractRedlineClinic {
  id: string;
  title: string;
  scene: string;
  riskLevel: string;
  badClause: string;
  relatedArticles: number[];
  diagnosis: string;
  safeClause: string;
}

export interface SeedFlashcard {
  id: string;
  articleNo: number;
  cardType: string;
  front: string;
  back: string;
}

export interface CorpusStats {
  totalArticles: number;
  sTierCount: number;
  aTierCount: number;
  articlesWithJudicialInterp: number;
  articlesWithSisterLaw: number;
  companionDocCount: number;
  interpDocCount: number;
  sisterLawDocCount: number;
  companionItemCount: number;
  interpMountsCount: number;
  sisterMountsCount: number;
  caseCount: number;
  routeCount: number;
  sandboxCount: number;
  redlineClinicCount: number;
}

export interface CorpusData {
  version: string;
  stats: CorpusStats;
  books: BookMeta[];
  articles: StatuteArticle[];
  companionDocs: CompanionLegalDoc[];
  cases: AuthoritativeCase[];
  thematicRoutes: ThematicRoute[];
  claimSandboxes: ClaimSandboxCase[];
  redlineClinics: ContractRedlineClinic[];
  seedFlashcards: SeedFlashcard[];
}

// ================== 动态个人学习与多端同步数据结构 ==================

export type MasteryStatus = 'unread' | 'studying' | 'focus' | 'mastered';

export interface ArticleProgressRecord {
  articleNo: number;
  status: MasteryStatus;
  readCount: number;
  updatedAt: number;
}

export type NoteCategory = '诉讼要件/代理词' | '非诉审查红线' | '类案纪要' | '理论札记';

export interface NoteSyncBase {
  scope: string;
  updatedAt: number;
}

export interface UserNoteRecord {
  id: string;
  articleNo: number;
  category: NoteCategory;
  title: string;
  content: string; // 支持 [[585]] 双向链接
  sourceUrl?: string; // 外部核实链接（案例库/法宝/元典/公报 URL）
  linkedArticles: number[];
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
  syncBase?: { hub?: NoteSyncBase; gist?: NoteSyncBase; legacySyncedAt?: number };
}

export type FsrsRating = 1 | 2 | 3 | 4; // 1:重来 2:吃力 3:掌握 4:熟稔

export interface FlashcardRecord {
  id: string;
  articleNo: number;
  cardType: string;
  front: string;
  back: string;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  dueAt: number;
  lastReviewedAt?: number;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface PracticeCompletionRecord {
  id: string; // sandboxId or clinicId
  kind: 'sandbox' | 'clinic';
  completed: boolean;
  score: number;
  attempts: number;
  updatedAt: number;
}

export type HighlightColor = 'amber' | 'rose' | 'emerald';

export interface StatuteHighlightRecord {
  id: string;
  targetKind: 'civil' | 'companion';
  articleNo: number;
  companionItemId?: string;
  companionTitle?: string;
  quote: string;
  color: HighlightColor;
  comment?: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface CitationCartItem {
  key: string;
  kind: 'civil' | 'companion';
  articleNo?: number;
  companionDocId?: string;
  companionItemId?: string;
  shortLabel: string;
  formalRef: string;
  fullCitation: string;
  summaryHint: string;
}

export interface ReadingCursor {
  articleNo: number;
  bookId: string;
  chapterTitle: string;
  summaryTitle: string;
  activeTab: 'read' | 'library' | 'routes' | 'arena' | 'notes' | 'sync';
  companionDocId?: string | null;
  routeId?: string | null;
  deviceId: string;
  deviceName: string;
  updatedAt: number;
}

export interface SyncSnapshot {
  schemaVersion: number;
  syncKey: string;
  cursor: ReadingCursor;
  remotePeerCursor?: ReadingCursor | null;
  progress: Record<number, ArticleProgressRecord>;
  companionReadIds?: Record<string, number>; // item.id -> 正负毫秒时间戳（Tombstone LWW）
  highlights?: Record<string, StatuteHighlightRecord>; // 跨端同步荧光笔划线与行内批注
  notes: Record<string, UserNoteRecord>;
  flashcards: Record<string, FlashcardRecord>;
  practice: Record<string, PracticeCompletionRecord>;
  dailyStudyCount: Record<string, number>; // YYYY-MM-DD -> 学习动作计数
  lastSyncedAt?: number;
}

export interface SyncConfig {
  syncKey: string;
  deviceName: string;
  enableServerSync: boolean;
  serverBaseUrl: string; // 默认为空表示同源 /api/sync，亦可填局域网/自建服务器地址
  hubAccessToken: string;
  gistToken: string; // 可选：GitHub Fine-grained Gist Token 跨公网免费同步
  gistId: string;
}

export interface BackupTargetsConfig {
  notionToken: string;
  notionPageUrl: string;
  notionDatabaseUrl: string;
  lastNotionPageUrl?: string;
  webdavUrl: string;
  webdavUsername: string;
  webdavPassword: string;
  localCloudDir: string; // 如 iCloud Drive / 飞书云盘 / 百度网盘同步目录
}

declare global {
  interface Window {
    __INLINE_CORPUS__?: CorpusData;
  }
}
