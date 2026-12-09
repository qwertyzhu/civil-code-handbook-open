import React, { useState } from 'react';
import {
  ArrowRight,
  BookmarkPlus,
  CheckCircle2,
  Compass,
  GitBranch,
  Play,
} from 'lucide-react';
import type {
  ArticleProgressRecord,
  CitationCartItem,
  StatuteArticle,
  ThematicRoute,
} from '../types';
import { formatCourtStatuteCitation, renderFormattedLegalText } from '../lib/formatText';

interface ThematicRoutesViewProps {
  routes: ThematicRoute[];
  articlesByNo: Map<number, StatuteArticle>;
  progress: Record<number, ArticleProgressRecord>;
  onStartRouteStep: (routeId: string, articleNo: number) => void;
  onAddBatchToCart?: (items: CitationCartItem[]) => void;
}

const CLAIM_BASIS_ORDER = [
  {
    seq: '第一顺位',
    title: '合同上请求权（主给付 / 违约救济）',
    desc: '最优先检索！有合同先审合同效力，合同有效则排斥不当得利与无因管理。',
    articles: [509, 577, 584, 585],
  },
  {
    seq: '第二顺位',
    title: '类似合同关系（缔约过失 / 无权代理）',
    desc: '合同不成立、无效、被撤销或越权代理未追认时，检索信赖利益赔偿。',
    articles: [157, 171, 500, 504],
  },
  {
    seq: '第三顺位',
    title: '无因管理上请求权',
    desc: '无法定义务或约定义务为避免他人利益受损失而管理事务，主张必要费用偿还。',
    articles: [979, 980],
  },
  {
    seq: '第四顺位',
    title: '物权关系上请求权（返还原物 / 排除妨害 / 占有保护）',
    desc: '物权追及力优先于普通债权，且原物返还请求权不适用普通三年诉讼时效（第196条）！',
    articles: [235, 236, 238, 462],
  },
  {
    seq: '第五顺位',
    title: '不当得利返还请求权（补充兜底）',
    desc: '无法律根据取得利益致他人受损；注意得利人善意时仅在现存利益范围内返还。',
    articles: [985, 986, 987],
  },
  {
    seq: '第六顺位',
    title: '侵权损害赔偿请求权（过错 / 无过错 / 竞合择一）',
    desc: '区分一般过错（1165①）、过错推定（1165②）与无过错责任（1166）；违约与侵权竞合依第186条择一有利路径起诉！',
    articles: [186, 1165, 1166, 1184],
  },
];

export const ThematicRoutesView: React.FC<ThematicRoutesViewProps> = ({
  routes,
  articlesByNo,
  progress,
  onStartRouteStep,
  onAddBatchToCart,
}) => {
  const [addedRouteId, setAddedRouteId] = useState<string | null>(null);
  return (
    <div className="space-y-5 pb-20 lg:pb-8">
      <div className="rounded-[14px] bg-surface text-ink p-5 sm:p-6 border border-line">
        <div className="flex items-center gap-2 text-accent text-xs font-semibold tracking-wide">
          <GitBranch className="w-4 h-4" />
          <span>跨编实务专题路线</span>
        </div>
        <h1 className="font-statute text-xl sm:text-2xl font-bold mt-1.5 text-ink">
          8 大跨编实务办案专题路线图
        </h1>
        <p className="text-xs sm:text-sm text-muted mt-1.5 leading-relaxed max-w-3xl">
          《民法典》采用潘德克顿总分结构，真实办案中的担保、合同效力、债的保全、公司代表越权等制度往往横跨多编与多部司法解释。按专题路线一站站串联精读，可直接建立起诉与合同审查的完整思维闭环。
        </p>
      </div>

      {/* 律师办案基本功底盘：王泽鉴式请求权基础六步检索顺序铁律 */}
      <div className="rounded-2xl bg-white border border-slate-200/90 p-5 space-y-3.5 shadow-xs">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Compass className="w-5 h-5 text-amber-600" />
            <h2 className="font-bold text-slate-900 text-sm sm:text-base">
              民商事诉讼办案思维底盘：请求权基础六大顺位检索法（严禁跳顺位漏项！）
            </h2>
          </div>
          <span className="text-[11px] text-slate-400">
            拿到疑难案情先按此 1→6 顺位逐层排查请求权与抗辩
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {CLAIM_BASIS_ORDER.map((step) => (
            <div
              key={step.seq}
              className="rounded-xl bg-slate-50/80 border border-slate-200/80 p-3.5 space-y-2"
            >
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-slate-900 text-amber-300 text-[10px] font-bold">
                  {step.seq}
                </span>
                <span className="font-bold text-slate-900 text-xs">{step.title}</span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">{step.desc}</p>
              <div className="flex items-center gap-1 flex-wrap pt-0.5">
                {step.articles.map((no) => (
                  <button
                    key={no}
                    type="button"
                    onClick={() => onStartRouteStep('', no)}
                    className="px-2 py-0.5 rounded bg-white hover:bg-amber-100 border border-slate-200 text-[11px] font-semibold text-slate-800 transition"
                  >
                    第{no}条↗
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        {routes.map((route) => {
          const masteredSteps = route.steps.filter((s) => {
            const st = progress[s.articleNo]?.status;
            return st === 'mastered' || st === 'focus';
          }).length;
          const pct = Math.round((masteredSteps / route.steps.length) * 100);
          const firstUnfinished =
            route.steps.find((s) => progress[s.articleNo]?.status !== 'mastered') ||
            route.steps[0];

          return (
            <div
              key={route.id}
              className="rounded-2xl bg-white border border-slate-200/90 shadow-xs p-5 flex flex-col justify-between space-y-4"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-900">
                    {route.tag}
                  </span>
                  <span className="text-xs text-slate-500 font-medium">
                    已点亮 {masteredSteps} / {route.steps.length} 站（{pct}%）
                  </span>
                </div>

                <div>
                  <h2 className="font-bold text-slate-900 text-base sm:text-lg">
                    {route.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">
                    {renderFormattedLegalText(route.summary)}
                  </p>
                </div>

                <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-amber-500 transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-100 p-3 text-xs text-slate-600">
                  <span className="font-semibold text-slate-800">适用办案场景：</span>
                  {renderFormattedLegalText(route.scenarioHint)}
                </div>

                {/* 步骤链条 */}
                <div className="space-y-1.5 pt-1">
                  {route.steps.map((step, idx) => {
                    const art = articlesByNo.get(step.articleNo);
                    const status = progress[step.articleNo]?.status || 'unread';
                    return (
                      <button
                        key={step.articleNo}
                        onClick={() => onStartRouteStep(route.id, step.articleNo)}
                        className="w-full text-left px-3 py-2 rounded-xl border border-slate-100 hover:border-amber-300 hover:bg-amber-50/40 transition flex items-start justify-between gap-2 group"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap text-xs">
                            <span className="w-4 h-4 rounded-full bg-slate-200 text-slate-700 text-[10px] font-bold inline-flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <span className="font-bold text-slate-900 group-hover:text-amber-800">
                              第{step.articleNo}条
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 text-[10px] font-semibold">
                              {step.role}
                            </span>
                            {art && (
                              <span className="text-slate-600 truncate">
                                {art.summaryTitle}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5 pl-5 line-clamp-2 leading-relaxed">
                            {renderFormattedLegalText(step.note)}
                          </p>
                        </div>
                        <div className="shrink-0 mt-0.5">
                          {status === 'mastered' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          ) : status === 'focus' ? (
                            <span className="text-xs">⭐</span>
                          ) : (
                            <ArrowRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-amber-600" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => onStartRouteStep(route.id, firstUnfinished.articleNo)}
                  className="flex-1 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-300 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {masteredSteps > 0
                    ? `继续专题研习（第${firstUnfinished.articleNo}条）`
                    : `开启全链路串联精读（共 ${route.steps.length} 站）`}
                </button>

                {onAddBatchToCart && (
                  <button
                    type="button"
                    onClick={() => {
                      const batch: CitationCartItem[] = route.steps
                        .map((s) => articlesByNo.get(s.articleNo))
                        .filter((a): a is StatuteArticle => !!a)
                        .map((a) => ({
                          key: `civil-${a.articleNo}`,
                          kind: 'civil',
                          articleNo: a.articleNo,
                          shortLabel: `《民法典》第${a.articleNo}条`,
                          formalRef: `《中华人民共和国民法典》${a.articleLabel}`,
                          fullCitation: formatCourtStatuteCitation(a),
                          summaryHint: a.summaryTitle,
                        }));
                      onAddBatchToCart(batch);
                      setAddedRouteId(route.id);
                      setTimeout(() => setAddedRouteId(null), 1800);
                    }}
                    className="px-3 py-2.5 rounded-xl border border-slate-200 hover:bg-amber-50 text-slate-700 hover:text-amber-950 text-xs font-semibold inline-flex items-center gap-1 shrink-0 transition"
                    title="将本专题全套关联条文一键加入右下角办案引文篮"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5 text-amber-600" />
                    {addedRouteId === route.id ? '已入引文篮' : '全套入篮'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
