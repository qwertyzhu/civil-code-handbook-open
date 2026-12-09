import React, { useEffect, useState } from 'react';
import { Highlighter, PenLine, Sparkles } from 'lucide-react';
import type { HighlightColor } from '../types';

export interface SelectionContextMeta {
  targetKind: 'civil' | 'companion';
  articleNo: number;
  companionItemId?: string;
  companionTitle?: string;
}

interface TextSelectionPopoverProps {
  onAddHighlight: (quote: string, color: HighlightColor, meta: SelectionContextMeta) => void;
  onAskAiSelection: (quote: string, meta: SelectionContextMeta) => void;
  onQuoteToNote: (quote: string, meta: SelectionContextMeta) => void;
}

export const TextSelectionPopover: React.FC<TextSelectionPopoverProps> = ({
  onAddHighlight,
  onAskAiSelection,
  onQuoteToNote,
}) => {
  const [pop, setPop] = useState<{
    quote: string;
    x: number;
    y: number;
    meta: SelectionContextMeta;
  } | null>(null);

  useEffect(() => {
    const checkSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setPop(null);
        return;
      }
      const text = sel.toString().trim().replace(/\s+/g, ' ');
      if (text.length < 2 || text.length > 280) {
        setPop(null);
        return;
      }

      const range = sel.getRangeAt(0);
      const anchorEl =
        range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? (range.commonAncestorContainer as HTMLElement)
          : range.commonAncestorContainer.parentElement;

      const zoneEl = anchorEl?.closest('[data-statute-zone]') as HTMLElement | null;
      if (!zoneEl) {
        setPop(null);
        return;
      }

      const targetKind =
        (zoneEl.getAttribute('data-statute-zone') as 'civil' | 'companion') || 'civil';
      const articleNo = Number(zoneEl.getAttribute('data-article-no') || '1') || 1;
      const companionItemId = zoneEl.getAttribute('data-comp-id') || undefined;
      const companionTitle = zoneEl.getAttribute('data-comp-title') || undefined;

      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setPop(null);
        return;
      }

      const clampedX = Math.min(
        window.innerWidth - 165,
        Math.max(165, rect.left + rect.width / 2)
      );
      const clampedY = Math.max(58, rect.top - 10);

      setPop({
        quote: text,
        x: clampedX,
        y: clampedY,
        meta: { targetKind, articleNo, companionItemId, companionTitle },
      });
    };

    const onPointerUp = () => {
      window.setTimeout(checkSelection, 30);
    };
    const onScroll = () => {
      setPop(null);
    };

    document.addEventListener('mouseup', onPointerUp);
    document.addEventListener('touchend', onPointerUp);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      document.removeEventListener('mouseup', onPointerUp);
      document.removeEventListener('touchend', onPointerUp);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  if (!pop) return null;

  const clearSel = () => {
    window.getSelection()?.removeAllRanges();
    setPop(null);
  };

  return (
    <div
      style={{
        left: `${pop.x}px`,
        top: `${pop.y}px`,
        transform: 'translate(-50%, -100%)',
      }}
      onMouseDown={(e) => e.preventDefault()}
      className="fixed z-50 rounded-xl bg-slate-950 text-white px-2 py-1.5 shadow-2xl border border-amber-400/40 flex items-center gap-1 text-xs whitespace-nowrap"
    >
      <button
        type="button"
        onClick={() => {
          onAddHighlight(pop.quote, 'amber', pop.meta);
          clearSel();
        }}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-slate-800 text-amber-300 font-semibold transition"
        title="用琥珀荧光笔标出重点（跨端自动同步）"
      >
        <Highlighter className="w-3.5 h-3.5" /> 重点划线
      </button>

      <button
        type="button"
        onClick={() => {
          onAddHighlight(pop.quote, 'rose', pop.meta);
          clearSel();
        }}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-slate-800 text-rose-300 font-semibold transition"
        title="用红线标出抗辩但书或合同红线"
      >
        🔴 红线
      </button>

      <span className="w-px h-3.5 bg-slate-700" />

      <button
        type="button"
        onClick={() => {
          onAskAiSelection(pop.quote, pop.meta);
          clearSel();
        }}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold transition"
      >
        <Sparkles className="w-3 h-3" /> 问 AI 此句
      </button>

      <button
        type="button"
        onClick={() => {
          onQuoteToNote(pop.quote, pop.meta);
          clearSel();
        }}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-slate-800 text-emerald-300 font-semibold transition"
      >
        <PenLine className="w-3.5 h-3.5" /> 摘录批注
      </button>
    </div>
  );
};
