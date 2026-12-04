'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { DefenseBankView, DefenseHighlight, DefenseRoundDetail } from '@hiremind/shared';
import { Button, cn, CodeExcerpt, formatClock, MonoLabel } from '@hiremind/ui';
import { highlightView, linesLabel, sortHighlights } from '@/lib/defense/detail';

/**
 * Línea de tiempo de lo que el entrevistador señaló y cuándo. Al elegir una entrada se ve ese
 * rango (fragmento verificado del ancla, con la banda ámbar) y se puede escuchar ese momento.
 */
export function HighlightTimeline({
  detail,
  bank,
  onSeek,
}: {
  detail: DefenseRoundDetail;
  bank: DefenseBankView | null;
  onSeek: (seconds: number) => void;
}) {
  const t = useTranslations('interviewDetail.defense.timeline');
  const highlights = sortHighlights(detail.highlights);
  const [selected, setSelected] = useState<number | null>(null);
  // Sin elección todavía se muestra el primero (la línea de tiempo puede llegar por sondeo).
  const current = highlights.find((h) => h.seq === selected) ?? highlights[0] ?? null;
  const orderOf = new Map(detail.questions.map((q) => [q.id, q.order]));

  const target = (h: DefenseHighlight) =>
    h.kind === 'code' ? `${h.path}:${linesLabel(h.startLine, h.endLine)}` : h.ref;

  return (
    <section aria-labelledby="defense-timeline-title" className="space-y-3">
      <h3 id="defense-timeline-title" className="label-mono text-text-3">
        {t('title', { n: highlights.length })}
      </h3>
      {highlights.length === 0 ? (
        <p className="border border-dashed border-border px-4 py-5 text-sm text-text-3">
          {t('empty')}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <ol aria-label={t('title', { n: highlights.length })} className="space-y-1">
            {highlights.map((h) => {
              const active = h.seq === current?.seq;
              const order = orderOf.get(h.questionId);
              return (
                <li key={h.seq} className="flex items-stretch gap-1">
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSelected(h.seq);
                    }}
                    className={cn(
                      'relative flex min-w-0 flex-1 items-baseline gap-3 border px-3 py-2 text-left transition-colors duration-150',
                      active
                        ? 'border-amber/60 bg-panel-raised'
                        : 'border-border bg-panel hover:border-text-3',
                    )}
                  >
                    {active ? (
                      <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-amber" />
                    ) : null}
                    <span className="shrink-0 font-mono text-xs tabular-nums text-amber-text">
                      {formatClock(h.atMs / 1000)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-xs text-foreground">
                        {target(h)}
                      </span>
                      <span className="block text-xs text-text-3">
                        {order ? t('question', { n: order }) : h.questionId}
                      </span>
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-auto"
                    aria-label={t('listen', { at: formatClock(h.atMs / 1000) })}
                    onClick={() => {
                      onSeek(h.atMs / 1000);
                    }}
                  >
                    ▶
                  </Button>
                </li>
              );
            })}
          </ol>
          <div aria-live="polite" className="min-w-0">
            {current ? <HighlightPreview highlight={current} bank={bank} /> : null}
          </div>
        </div>
      )}
    </section>
  );
}

function HighlightPreview({
  highlight,
  bank,
}: {
  highlight: DefenseHighlight;
  bank: DefenseBankView | null;
}) {
  const t = useTranslations('interviewDetail.defense.timeline');
  const view = highlightView(bank, highlight);
  if (view?.kind === 'code') {
    return (
      <CodeExcerpt
        code={view.code}
        startLine={view.startLine}
        highlight={view.highlight}
        highlightLabel={t('pointed')}
        caption={`${view.path} · ${t('pointedLines', { lines: linesLabel(view.highlight.startLine, view.highlight.endLine) })}`}
      />
    );
  }
  if (view?.kind === 'evidence') {
    return (
      <div data-theme="dark" className="border border-border bg-code">
        <p className="border-b border-code-foreground/10 px-3 py-1.5 font-mono text-[0.6875rem] text-code-foreground/70">
          {view.label}
        </p>
        <p className="hm-code-band max-h-80 overflow-y-auto whitespace-pre-wrap px-4 py-3 text-sm text-code-foreground/90">
          {view.excerpt}
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-1 border border-dashed border-border px-4 py-5">
      <MonoLabel className="text-text-3">
        {highlight.kind === 'code'
          ? `${highlight.path}:${linesLabel(highlight.startLine, highlight.endLine)}`
          : highlight.ref}
      </MonoLabel>
      <p className="text-sm text-text-3">{t('outsideAnchor')}</p>
    </div>
  );
}
