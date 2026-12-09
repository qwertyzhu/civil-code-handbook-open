import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  BookOpenCheck,
  Brain,
  Calculator,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  FileWarning,
  Gavel,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  AuthoritativeCase,
  ClaimSandboxCase,
  ContractRedlineClinic,
  FlashcardRecord,
  FsrsRating,
  PracticeCompletionRecord,
  StatuteArticle,
} from '../types';
import { previewNextIntervalLabel } from '../lib/fsrs';
import { getDueCards, watchFlashcardDueTimes } from '../lib/flashcardDueQueue';
import { renderFormattedLegalText, stripMarkdownBold } from '../lib/formatText';
import { LegalCalculatorsPanel } from './LegalCalculatorsPanel';

interface PracticeArenaViewProps {
  sandboxes: ClaimSandboxCase[];
  clinics: ContractRedlineClinic[];
  cases: AuthoritativeCase[];
  flashcards: Record<string, FlashcardRecord>;
  practiceRecords: Record<string, PracticeCompletionRecord>;
  articlesByNo: Map<number, StatuteArticle>;
  onJumpArticle: (articleNo: number) => void;
  onCompletePractice: (id: string, kind: 'sandbox' | 'clinic', score: number) => void;
  onReviewCard: (cardId: string, rating: FsrsRating) => void;
  onCreateCustomCard: (articleNo: number, cardType: string, front: string, back: string) => void;
}

export const PracticeArenaView: React.FC<PracticeArenaViewProps> = ({
  sandboxes,
  clinics,
  cases,
  flashcards,
  practiceRecords,
  articlesByNo,
  onJumpArticle,
  onCompletePractice,
  onReviewCard,
  onCreateCustomCard,
}) => {
  const [subTab, setSubTab] = useState<
    'sandbox' | 'redline' | 'flashcards' | 'cases' | 'calculators'
  >('sandbox');
  const [caseQuery, setCaseQuery] = useState('');
  const [caseToast, setCaseToast] = useState<string | null>(null);

  // ====== 子模块1：诉讼请求权沙盘状态 ======
  const [activeSandboxIdx, setActiveSandboxIdx] = useState(0);
  const [sandboxStep, setSandboxStep] = useState<1 | 2 | 3>(1);
  const [selectedClaims, setSelectedClaims] = useState<number[]>([]);
  const [selectedDefenses, setSelectedDefenses] = useState<number[]>([]);
  const [selectedConclusion, setSelectedConclusion] = useState<number | null>(null);
  const [sandboxSubmitted, setSandboxSubmitted] = useState(false);

  const currentSandbox = sandboxes[activeSandboxIdx];

  const switchSandbox = (idx: number) => {
    setActiveSandboxIdx(idx);
    setSandboxStep(1);
    setSelectedClaims([]);
    setSelectedDefenses([]);
    setSelectedConclusion(null);
    setSandboxSubmitted(false);
  };

  const toggleNumber = (arr: number[], n: number) =>
    arr.includes(n) ? arr.filter((x) => x !== n) : [...arr, n];

  const handleSubmitSandbox = () => {
    if (selectedConclusion === null) return;
    const correctClaims = currentSandbox.claimOptions
      .filter((o) => o.isCorrect)
      .map((o) => o.articleNo);
    const correctDefs = currentSandbox.defenseOptions
      .filter((o) => o.isCorrect)
      .map((o) => o.articleNo);

    let pts = 0;
    if (selectedConclusion === currentSandbox.correctConclusionIndex) pts += 50;
    const claimHit =
      correctClaims.every((n) => selectedClaims.includes(n)) &&
      selectedClaims.length === correctClaims.length;
    const defHit =
      correctDefs.every((n) => selectedDefenses.includes(n)) &&
      selectedDefenses.length === correctDefs.length;
    if (claimHit) pts += 25;
    else if (selectedClaims.some((n) => correctClaims.includes(n))) pts += 12;
    if (defHit) pts += 25;
    else if (selectedDefenses.some((n) => correctDefs.includes(n))) pts += 12;

    setSandboxSubmitted(true);
    onCompletePractice(currentSandbox.id, 'sandbox', pts);
  };

  // ====== 子模块2：非诉合同排雷诊所状态 ======
  const [revealedClinics, setRevealedClinics] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const revealClinic = (id: string) => {
    setRevealedClinics((prev) => ({ ...prev, [id]: true }));
    onCompletePractice(id, 'clinic', 100);
  };

  const copySafeClause = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(stripMarkdownBold(text));
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore
    }
  };

  // ====== 子模块3：FSRS 间隔重复闪卡状态 ======
  const [flipped, setFlipped] = useState(false);
  const [showNewCardForm, setShowNewCardForm] = useState(false);
  const [newArtNo, setNewArtNo] = useState('585');
  const [newFront, setNewFront] = useState('');
  const [newBack, setNewBack] = useState('');

  const allActiveCards = useMemo(
    () => Object.values(flashcards).filter((c) => !c.deletedAt),
    [flashcards]
  );

  const [now, setNow] = useState(Date.now);
  useEffect(() => watchFlashcardDueTimes(allActiveCards, setNow), [allActiveCards]);
  const dueCards = useMemo(() => getDueCards(allActiveCards, now), [allActiveCards, now]);

  const currentCard = dueCards[0] || null;

  const handleGrade = (rating: FsrsRating) => {
    if (!currentCard) return;
    setFlipped(false);
    onReviewCard(currentCard.id, rating);
  };

  const completedSandboxCount = sandboxes.filter(
    (s) => practiceRecords[s.id]?.completed
  ).length;
  const completedClinicCount = clinics.filter(
    (c) => practiceRecords[c.id]?.completed
  ).length;

  return (
    <div className="space-y-5 pb-20 lg:pb-8">
      {/* 顶部精简实务训练模式切换器 */}
      <div className="rounded-[14px] bg-surface border border-line p-1.5 flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setSubTab('sandbox')}
          className={`flex-1 min-w-[120px] min-h-[40px] py-2 px-3 rounded-lg text-xs sm:text-[13px] font-semibold flex items-center justify-center gap-1.5 transition ${
            subTab === 'sandbox'
              ? 'bg-accent text-on-accent'
              : 'text-muted hover:text-ink hover:bg-surface-alt'
          }`}
        >
          <Gavel className="w-4 h-4 shrink-0" />
          <span className="tabular-nums">请求权沙盘 ({completedSandboxCount}/{sandboxes.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('redline')}
          className={`flex-1 min-w-[120px] min-h-[40px] py-2 px-3 rounded-lg text-xs sm:text-[13px] font-semibold flex items-center justify-center gap-1.5 transition ${
            subTab === 'redline'
              ? 'bg-accent text-on-accent'
              : 'text-muted hover:text-ink hover:bg-surface-alt'
          }`}
        >
          <FileWarning className="w-4 h-4 shrink-0" />
          <span className="tabular-nums">合同排雷 ({completedClinicCount}/{clinics.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('flashcards')}
          className={`flex-1 min-w-[115px] min-h-[40px] py-2 px-3 rounded-lg text-xs sm:text-[13px] font-semibold flex items-center justify-center gap-1.5 transition ${
            subTab === 'flashcards'
              ? 'bg-accent text-on-accent'
              : 'text-muted hover:text-ink hover:bg-surface-alt'
          }`}
        >
          <Brain className="w-4 h-4 shrink-0" />
          <span className="tabular-nums">FSRS 闪卡 ({dueCards.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('cases')}
          className={`flex-1 min-w-[115px] min-h-[40px] py-2 px-3 rounded-lg text-xs sm:text-[13px] font-semibold flex items-center justify-center gap-1.5 transition ${
            subTab === 'cases'
              ? 'bg-accent text-on-accent'
              : 'text-muted hover:text-ink hover:bg-surface-alt'
          }`}
        >
          <BookOpenCheck className="w-4 h-4 shrink-0" />
          <span className="tabular-nums">典型案例 ({cases.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('calculators')}
          className={`flex-1 min-w-[115px] min-h-[40px] py-2 px-3 rounded-lg text-xs sm:text-[13px] font-semibold flex items-center justify-center gap-1.5 transition ${
            subTab === 'calculators'
              ? 'bg-accent text-on-accent'
              : 'text-muted hover:text-ink hover:bg-surface-alt'
          }`}
        >
          <Calculator className="w-4 h-4 shrink-0" />
          <span>实务速算</span>
        </button>
      </div>

      {/* ================== 1. 诉讼请求权基础排查沙盘 ================== */}
      {subTab === 'sandbox' && currentSandbox && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* 左侧题目列表 */}
          <div className="lg:col-span-4 rounded-2xl bg-white border border-slate-200/90 p-3.5 space-y-1.5 h-fit">
            <div className="text-xs font-bold text-slate-500 px-2 py-1">
              实战案情推演题库（10 案）
            </div>
            {sandboxes.map((sb, idx) => {
              const rec = practiceRecords[sb.id];
              return (
                <button
                  key={sb.id}
                  onClick={() => switchSandbox(idx)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition flex items-start justify-between gap-2 ${
                    idx === activeSandboxIdx
                      ? 'bg-slate-900 text-amber-300 font-semibold'
                      : 'hover:bg-slate-100 text-slate-700'
                  }`}
                >
                  <span className="line-clamp-2">{sb.title}</span>
                  {rec?.completed && (
                    <span
                      className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        idx === activeSandboxIdx
                          ? 'bg-amber-400 text-slate-950'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {rec.score}分
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* 右侧交互推演区 */}
          <div className="lg:col-span-8 rounded-2xl bg-white border border-slate-200/90 p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 text-xs font-semibold">
                  {currentSandbox.category}
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-xs">
                  难度：{currentSandbox.difficulty}
                </span>
              </div>
              {sandboxSubmitted && (
                <button
                  onClick={() => switchSandbox(activeSandboxIdx)}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> 重做本案
                </button>
              )}
            </div>

            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              {currentSandbox.title}
            </h2>

            <div className="rounded-xl bg-canvas border border-line p-4 sm:p-5 text-[15px] text-ink leading-[1.85] font-statute">
              <div className="font-sans text-[11px] font-semibold text-muted tracking-wider mb-1.5">
                案情事实（常驻对照）
              </div>
              {currentSandbox.facts}
            </div>

            {/* 单步进度条：请求权 → 抗辩 → 结论（提交后可全览复盘） */}
            {!sandboxSubmitted && (
              <div className="grid grid-cols-3 gap-2 text-xs">
                {[
                  { step: 1 as const, label: `① 请求权基础 (${selectedClaims.length})` },
                  { step: 2 as const, label: `② 抗辩依据 (${selectedDefenses.length})` },
                  {
                    step: 3 as const,
                    label: `③ 裁判结论 ${selectedConclusion !== null ? '✓' : ''}`,
                  },
                ].map((st) => (
                  <button
                    key={st.step}
                    type="button"
                    onClick={() => setSandboxStep(st.step)}
                    className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border font-semibold transition tabular-nums ${
                      sandboxStep === st.step
                        ? 'bg-accent-soft border-accent text-accent'
                        : 'bg-canvas border-line text-muted hover:text-ink'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            )}

            {/* 第一步：勾选原告请求权基础 */}
            {(sandboxSubmitted || sandboxStep === 1) && (
            <div className="space-y-2.5">
              <div className="text-xs sm:text-sm font-bold text-ink">
                第一步（原告视角）：勾选本案可检索适用的请求权基础规范（可多选）
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {currentSandbox.claimOptions.map((opt, oIdx) => {
                  const checked = selectedClaims.includes(opt.articleNo);
                  const stateCls = sandboxSubmitted
                    ? opt.isCorrect
                      ? 'border-good-line bg-good-bg text-good'
                      : checked
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line opacity-60'
                    : checked
                    ? 'border-accent bg-accent-soft text-ink font-semibold'
                    : 'border-line hover:bg-surface-alt text-ink';

                  return (
                    <div
                      key={opt.articleNo}
                      onClick={() =>
                        !sandboxSubmitted &&
                        setSelectedClaims((prev) => toggleNumber(prev, opt.articleNo))
                      }
                      className={`cursor-pointer rounded-xl border p-3 text-xs flex items-start justify-between gap-2 transition ${stateCls}`}
                    >
                      <span>
                        <strong className="mr-1 tabular-nums">{oIdx + 1}.</strong>
                        {opt.label}
                        {sandboxSubmitted && (
                          <span className="ml-1.5 font-bold">
                            {opt.isCorrect ? (checked ? '✓ 正确' : '（漏选）') : checked ? '✗ 误选' : ''}
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onJumpArticle(opt.articleNo);
                        }}
                        className="shrink-0 text-[11px] text-accent hover:underline"
                      >
                        查条文
                      </button>
                    </div>
                  );
                })}
              </div>
              {!sandboxSubmitted && (
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => setSandboxStep(2)}
                    className="min-h-[38px] px-4 py-1.5 rounded-lg bg-accent text-on-accent text-xs font-semibold hover:bg-accent-hover transition"
                  >
                    下一步：排查被告抗辩 →
                  </button>
                </div>
              )}
            </div>
            )}

            {/* 第二步：勾选被告抗辩规范 */}
            {(sandboxSubmitted || sandboxStep === 2) && (
            <div className="space-y-2.5">
              <div className="text-xs sm:text-sm font-bold text-ink">
                第二步（被告/反方视角）：勾选核心阻却、减责或程序抗辩依据（可多选）
              </div>
              <div className="grid grid-cols-1 gap-2">
                {currentSandbox.defenseOptions.map((opt, idx) => {
                  const checked = selectedDefenses.includes(opt.articleNo);
                  const stateCls = sandboxSubmitted
                    ? opt.isCorrect
                      ? 'border-good-line bg-good-bg text-good'
                      : checked
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line opacity-60'
                    : checked
                    ? 'border-accent bg-accent-soft text-ink font-semibold'
                    : 'border-line hover:bg-surface-alt text-ink';

                  return (
                    <div
                      key={`${opt.articleNo}-${idx}`}
                      onClick={() =>
                        !sandboxSubmitted &&
                        setSelectedDefenses((prev) => toggleNumber(prev, opt.articleNo))
                      }
                      className={`cursor-pointer rounded-xl border p-3 text-xs flex items-start justify-between gap-2 transition ${stateCls}`}
                    >
                      <span>
                        <strong className="mr-1 tabular-nums">{idx + 1}.</strong>
                        {opt.label}
                        {sandboxSubmitted && (
                          <span className="ml-1.5 font-bold">
                            {opt.isCorrect ? (checked ? '✓ 正确' : '（漏选）') : checked ? '✗ 误选' : ''}
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onJumpArticle(opt.articleNo);
                        }}
                        className="shrink-0 text-[11px] text-accent hover:underline"
                      >
                        查条文
                      </button>
                    </div>
                  );
                })}
              </div>
              {!sandboxSubmitted && (
                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => setSandboxStep(1)}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-line bg-canvas text-ink text-xs font-medium hover:bg-surface-alt transition"
                  >
                    ← 返回改答请求权
                  </button>
                  <button
                    type="button"
                    onClick={() => setSandboxStep(3)}
                    className="min-h-[38px] px-4 py-1.5 rounded-lg bg-accent text-on-accent text-xs font-semibold hover:bg-accent-hover transition"
                  >
                    下一步：作裁判结论 →
                  </button>
                </div>
              )}
            </div>
            )}

            {/* 第三步：裁判结论判断 */}
            {(sandboxSubmitted || sandboxStep === 3) && (
            <div className="space-y-2.5">
              <div className="text-xs sm:text-sm font-bold text-ink">
                第三步（裁判结论）：{currentSandbox.conclusionQuestion}
              </div>
              <div className="space-y-2">
                {currentSandbox.conclusionChoices.map((choice, cIdx) => {
                  const isSel = selectedConclusion === cIdx;
                  const isRight = cIdx === currentSandbox.correctConclusionIndex;
                  const cls = sandboxSubmitted
                    ? isRight
                      ? 'border-good-line bg-good-bg text-good font-semibold'
                      : isSel
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line opacity-60'
                    : isSel
                    ? 'border-accent bg-accent-soft text-accent font-semibold'
                    : 'border-line hover:bg-surface-alt text-ink';

                  return (
                    <button
                      type="button"
                      key={cIdx}
                      disabled={sandboxSubmitted}
                      onClick={() => setSelectedConclusion(cIdx)}
                      className={`w-full text-left rounded-xl border p-3.5 text-xs sm:text-sm leading-relaxed transition ${cls}`}
                    >
                      <strong className="mr-1.5">{String.fromCharCode(65 + cIdx)}.</strong>
                      {choice}
                      {sandboxSubmitted && (
                        <span className="ml-2 text-xs font-bold">
                          {isRight ? '✓ 参考结论' : isSel ? '✗ 你的选择' : ''}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {!sandboxSubmitted && (
                <div className="flex items-center justify-between gap-2 pt-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setSandboxStep(2)}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg border border-line bg-canvas text-ink text-xs font-medium hover:bg-surface-alt transition"
                  >
                    ← 返回改答抗辩
                  </button>
                  <button
                    type="button"
                    disabled={selectedConclusion === null}
                    onClick={handleSubmitSandbox}
                    className="flex-1 sm:flex-none min-h-[42px] px-6 py-2.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-40 text-on-accent font-bold text-sm transition"
                  >
                    提交推演并解锁解析
                  </button>
                </div>
              )}
            </div>
            )}

            {sandboxSubmitted && (
              <div className="rounded-2xl bg-amber-50/70 border border-amber-300 p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-950 text-sm flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-amber-600" />
                    请求权检索与实务攻防深度复盘
                  </span>
                  {activeSandboxIdx < sandboxes.length - 1 && (
                    <button
                      onClick={() => switchSandbox(activeSandboxIdx + 1)}
                      className="px-3 py-1 rounded-lg bg-slate-900 text-amber-300 text-xs font-semibold"
                    >
                      下一案 →
                    </button>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                  {renderFormattedLegalText(currentSandbox.reviewAnalysis)}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================== 2. 非诉合同条款“排雷诊所” ================== */}
      {subTab === 'redline' && (
        <div className="space-y-4">
          {clinics.map((clinic) => {
            const isRevealed = !!revealedClinics[clinic.id];
            return (
              <div
                key={clinic.id}
                className="rounded-2xl bg-white border border-slate-200/90 shadow-xs p-5 sm:p-6 space-y-4"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                        clinic.riskLevel.includes('高危') || clinic.riskLevel.includes('无效')
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {clinic.riskLevel}
                    </span>
                    <span className="text-xs text-slate-500">{clinic.scene}</span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {clinic.relatedArticles.map((no) => (
                      <button
                        key={no}
                        onClick={() => onJumpArticle(no)}
                        className="px-2 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-medium"
                      >
                        关联第{no}条
                      </button>
                    ))}
                  </div>
                </div>

                <h3 className="font-bold text-slate-900 text-base sm:text-lg">
                  {clinic.title}
                </h3>

                {/* 缺陷原始条款 */}
                <div className="rounded-xl bg-rose-50/50 border border-rose-200 p-4 space-y-1.5">
                  <div className="text-xs font-bold text-rose-900 flex items-center gap-1.5">
                    <AlertOctagon className="w-4 h-4 text-rose-600" />
                    待审问题原稿条款（请先独立思考风险漏洞所在）：
                  </div>
                  <p className="text-sm text-slate-800 font-serif leading-relaxed">
                    “{clinic.badClause}”
                  </p>
                </div>

                {!isRevealed ? (
                  <button
                    onClick={() => revealClinic(clinic.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-amber-300 hover:bg-slate-800 text-xs sm:text-sm font-semibold transition"
                  >
                    <Eye className="w-4 h-4" /> 揭晓法条排雷诊断与律师修订示范条款
                  </button>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
                    <div className="rounded-xl bg-amber-50/60 border border-amber-200 p-4 space-y-2">
                      <div className="text-xs font-bold text-amber-950">
                        🔍 法条穿透风险诊断
                      </div>
                      <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                        {renderFormattedLegalText(clinic.diagnosis)}
                      </p>
                    </div>

                    <div className="rounded-xl bg-emerald-50/60 border border-emerald-200 p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-emerald-950 flex items-center gap-1">
                          <ShieldCheck className="w-4 h-4 text-emerald-600" />
                          律师修订安全示范条款（可直接办案复用）
                        </span>
                        <button
                          onClick={() => copySafeClause(clinic.id, clinic.safeClause)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-emerald-200 text-emerald-900 text-[11px] font-semibold hover:bg-emerald-100"
                        >
                          {copiedId === clinic.id ? (
                            <>
                              <Check className="w-3 h-3" /> 已复制
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" /> 一键复制条款
                            </>
                          )}
                        </button>
                      </div>
                      <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                        {renderFormattedLegalText(clinic.safeClause)}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ================== 3. FSRS 间隔重复记忆闪卡（居中 640–720px 单卡聚焦） ================== */}
      {subTab === 'flashcards' && (
        <div className="max-w-[700px] mx-auto space-y-5 py-2">
          <div className="flex items-center justify-between gap-2 text-xs text-muted px-1">
            <div className="inline-flex items-center gap-2">
              <span className="px-2.5 py-1 rounded-full bg-accent-soft text-accent border border-accent/25 font-bold tabular-nums">
                {dueCards.length > 0
                  ? `待复习 1 / ${dueCards.length}`
                  : '今日已清零'}
              </span>
              <span className="tabular-nums">总卡池 {allActiveCards.length} 张</span>
            </div>
            <button
              type="button"
              onClick={() => setShowNewCardForm((v) => !v)}
              className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface border border-line text-ink font-semibold hover:bg-surface-alt"
            >
              <Plus className="w-3.5 h-3.5" /> 自建实务闪卡
            </button>
          </div>

          {showNewCardForm && (
            <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
              <div className="text-sm font-bold text-slate-900">新建自定义民法典实务闪卡</div>
              <div className="flex items-center gap-2 text-xs">
                <label className="text-slate-600 font-medium">关联条号：</label>
                <input
                  type="number"
                  min={1}
                  max={1260}
                  value={newArtNo}
                  onChange={(e) => setNewArtNo(e.target.value)}
                  className="w-24 px-2.5 py-1 rounded-lg border border-slate-200"
                />
              </div>
              <input
                value={newFront}
                onChange={(e) => setNewFront(e.target.value)}
                placeholder="卡片正面设问（如：债权人撤销权的除斥期间起算与律师费负担规则？）"
                className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-200"
              />
              <textarea
                rows={3}
                value={newBack}
                onChange={(e) => setNewBack(e.target.value)}
                placeholder="卡片背面标准答案与司解依据…"
                className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-200"
              />
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setShowNewCardForm(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-500"
                >
                  取消
                </button>
                <button
                  onClick={() => {
                    if (!newFront.trim() || !newBack.trim()) return;
                    const no = Math.min(1260, Math.max(1, Number(newArtNo) || 1));
                    onCreateCustomCard(no, '自建实务卡', newFront.trim(), newBack.trim());
                    setNewFront('');
                    setNewBack('');
                    setShowNewCardForm(false);
                  }}
                  className="px-4 py-1.5 rounded-xl bg-slate-900 text-amber-300 text-xs font-semibold"
                >
                  保存闪卡
                </button>
              </div>
            </div>
          )}

          {!currentCard ? (
            <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-3">
              <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto" />
              <h3 className="text-lg font-bold text-slate-900">
                太棒了！今日到期核心法条闪卡已全部清零
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                FSRS 算法已根据你的记忆熟练度动态排好下次复习周期。你也可以在精读任意法条时点击「转入 FSRS 间隔复习闪卡」继续扩充个人记忆库。
              </p>
            </div>
          ) : (
            <div className="rounded-[18px] bg-surface border border-line p-6 sm:p-10 space-y-7 min-h-[340px] flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="px-2.5 py-0.5 rounded bg-accent-soft text-accent border border-accent/25 font-semibold">
                  {currentCard.cardType}
                </span>
                <button
                  type="button"
                  onClick={() => onJumpArticle(currentCard.articleNo)}
                  className="text-accent hover:underline font-medium"
                >
                  查阅第{currentCard.articleNo}条
                  {flipped && articlesByNo.get(currentCard.articleNo)
                    ? ` · ${articlesByNo.get(currentCard.articleNo)!.summaryTitle}`
                    : ''}{' '}
                  →
                </button>
              </div>

              <div className="min-h-[160px] flex flex-col justify-center">
                <div className="text-[11px] font-semibold text-muted tracking-wider mb-3">
                  实务考点
                </div>
                <p className="font-statute text-xl sm:text-[23px] font-bold text-ink leading-[1.65]">
                  {currentCard.front}
                </p>
              </div>

              {!flipped ? (
                <button
                  type="button"
                  onClick={() => setFlipped(true)}
                  className="desk-stamp-pop w-full min-h-[48px] py-3.5 rounded-xl bg-accent hover:bg-accent-hover text-on-accent font-bold text-sm transition"
                >
                  翻面核对法条与司解要点
                </button>
              ) : (
                <div className="space-y-5 pt-5 border-t border-line pb-2">
                  <div className="rounded-xl bg-good-bg border border-good-line p-4 sm:p-5">
                    <div className="text-xs font-bold text-good mb-2">
                      参考解析与法条依据
                    </div>
                    <p className="font-statute text-[15px] sm:text-base text-ink whitespace-pre-line leading-[1.85]">
                      {currentCard.back}
                    </p>
                  </div>

                  <div>
                    <div className="text-xs text-center text-muted mb-2.5">
                      评估回忆准确度（FSRS 动态安排下次间隔）：
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {(
                        [
                          {
                            rating: 1 as FsrsRating,
                            label: '遗忘重来',
                            cls: 'bg-accent-soft hover:opacity-90 text-accent border-accent/35',
                          },
                          {
                            rating: 2 as FsrsRating,
                            label: '略感吃力',
                            cls: 'bg-warn-bg hover:opacity-90 text-warn border-warn-line',
                          },
                          {
                            rating: 3 as FsrsRating,
                            label: '准确掌握',
                            cls: 'bg-good-bg hover:opacity-90 text-good border-good-line',
                          },
                          {
                            rating: 4 as FsrsRating,
                            label: '倒背如流',
                            cls: 'bg-surface-alt hover:opacity-90 text-ink border-line',
                          },
                        ] as const
                      ).map((btn) => (
                        <button
                          key={btn.rating}
                          type="button"
                          onClick={() => handleGrade(btn.rating)}
                          className={`desk-stamp-pop min-h-[50px] py-2.5 px-2 rounded-xl border text-center transition ${btn.cls}`}
                        >
                          <div className="text-xs font-bold">{btn.label}</div>
                          <div className="text-[11px] opacity-80 mt-0.5 tabular-nums">
                            {previewNextIntervalLabel(currentCard, btn.rating)}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================== 4. 权威案例总库与浏览器核验专页 ================== */}
      {subTab === 'cases' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-white border border-slate-200/90 p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <input
              value={caseQuery}
              onChange={(e) => setCaseQuery(e.target.value)}
              placeholder="筛选案例（输入关键词如：违约金、代位权、保理、遗嘱、自甘风险、夫妻共同债务…）"
              className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm focus:outline-none focus:border-amber-500"
            />
            <div className="flex items-center gap-2 text-xs shrink-0">
              <a
                href="https://rmfyalk.court.gov.cn/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-900 text-amber-300 font-semibold hover:bg-slate-800"
              >
                <ExternalLink className="w-3.5 h-3.5" /> 人民法院案例库官网↗
              </a>
              <a
                href="https://www.court.gov.cn/shenpan/gengduo/77.html"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 text-slate-700 font-semibold hover:bg-slate-50"
              >
                最高法指导案例库↗
              </a>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {cases
              .filter((c) => {
                const q = caseQuery.trim();
                if (!q) return true;
                return (
                  c.title.includes(q) ||
                  c.holdingGist.includes(q) ||
                  c.facts.includes(q) ||
                  c.source.includes(q) ||
                  c.linkedArticles.some((no) => String(no) === q)
                );
              })
              .map((c) => (
                <div
                  key={c.id}
                  className="rounded-2xl bg-white border border-slate-200/90 p-5 flex flex-col justify-between space-y-3 shadow-xs"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-950 font-bold text-[11px]">
                        {c.source}
                      </span>
                      <div className="flex items-center gap-1 flex-wrap">
                        {c.linkedArticles.slice(0, 5).map((no) => (
                          <button
                            key={no}
                            onClick={() => onJumpArticle(no)}
                            className="px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-[11px] font-medium"
                          >
                            第{no}条
                          </button>
                        ))}
                      </div>
                    </div>

                    <h3 className="font-bold text-slate-900 text-sm sm:text-base">
                      {c.title}
                    </h3>

                    {c.facts && (
                      <p className="text-xs text-slate-600 leading-relaxed">
                        <strong className="text-slate-800">【基本案情】</strong>
                        {c.facts}
                      </p>
                    )}

                    <div className="rounded-xl bg-amber-50/50 border border-amber-200/70 p-3 text-xs sm:text-sm text-slate-800 leading-relaxed">
                      <strong className="text-amber-950">【裁判要旨】</strong>
                      {c.holdingGist}
                    </div>

                    {c.analysis && (
                      <p className="text-xs text-slate-600 leading-relaxed">
                        <strong className="text-slate-800">【实务解析】</strong>
                        {c.analysis}
                      </p>
                    )}
                  </div>

                  {/* 底部浏览器核实跳转组 */}
                  <div className="pt-3 border-t border-slate-100 flex items-center gap-2 flex-wrap text-xs">
                    {c.verifyUrl && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (c.verifyUrl?.includes('rmfyalk') && (c.verifyQuery || c.title)) {
                            try {
                              await navigator.clipboard.writeText(c.verifyQuery || c.title);
                              setCaseToast(
                                `已复制检索词「${c.verifyQuery || c.title}」，在打开的人民法院案例库直接粘贴即可核查`
                              );
                              setTimeout(() => setCaseToast(null), 3500);
                            } catch {
                              // ignore
                            }
                          }
                          window.open(c.verifyUrl, '_blank', 'noopener,noreferrer');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-amber-300 hover:bg-slate-800 font-semibold transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        {c.verifyLabel || '跳转浏览器官方源核实'}↗
                      </button>
                    )}
                    {c.secondaryUrl && (
                      <a
                        href={c.secondaryUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium"
                      >
                        典型案例档案全文↗
                      </a>
                    )}
                    <a
                      href={`https://www.bing.com/search?q=${encodeURIComponent(
                        `site:court.gov.cn "${c.verifyQuery || c.title}"`
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50/50 hover:bg-indigo-100 text-indigo-800 font-medium"
                    >
                      搜最高法官网原文↗
                    </a>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* ================== 5. 违约金 / 定金 / 死线交互速算器 ================== */}
      {subTab === 'calculators' && (
        <LegalCalculatorsPanel onJumpArticle={onJumpArticle} />
      )}

      {caseToast && (
        <div className="fixed bottom-20 lg:bottom-6 right-6 z-50 px-4 py-2.5 rounded-xl bg-indigo-950 text-amber-200 text-xs font-semibold shadow-lg flex items-center gap-2 max-w-md">
          <ExternalLink className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{caseToast}</span>
        </div>
      )}
    </div>
  );
};
