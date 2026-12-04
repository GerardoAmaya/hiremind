'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Button, cn, SegmentedMeter, SignalBars, usePrefersReducedMotion } from '@hiremind/ui';
import { PLAY_SAMPLE_EVENT } from './demo-launcher';

/**
 * Guion de la entrevista de ejemplo pregrabada (TechTeam Solutions, candidata ficticia). Es el
 * respaldo sin costo del demo: no llama a la API ni a la IA. `kind` decide color y etiqueta.
 */
const EVENTS = [
  { id: 'e1', time: '00:04', kind: 'interviewer' },
  { id: 'e2', time: '00:21', kind: 'candidate' },
  { id: 'e3', time: '02:47', kind: 'interviewer' },
  { id: 'e4', time: '03:02', kind: 'candidate' },
  { id: 'e5', time: '18:30', kind: 'system' },
  { id: 'e6', time: '61:14', kind: 'system' },
  { id: 'e7', time: '64:05', kind: 'lead' },
  { id: 'e8', time: '64:31', kind: 'candidate' },
  { id: 'e9', time: '70:00', kind: 'system' },
] as const;
const STEP_MS = 2600;

const KIND_STYLE = {
  interviewer: { bar: 'border-amber', label: 'text-amber-text' },
  lead: { bar: 'border-amber', label: 'text-amber-text' },
  candidate: { bar: 'border-candidate', label: 'text-candidate' },
  system: { bar: 'border-text-3', label: 'text-text-3' },
} as const;

export function SampleReplay() {
  const t = useTranslations('landing.sample');
  const reduce = usePrefersReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const last = EVENTS.length - 1;

  // El botón "Ver la entrevista de ejemplo" (hero o error del demo) la arranca desde aquí.
  useEffect(() => {
    const onPlay = () => {
      setIndex(0);
      setPlaying(true);
      rootRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener(PLAY_SAMPLE_EVENT, onPlay);
    return () => {
      window.removeEventListener(PLAY_SAMPLE_EVENT, onPlay);
    };
  }, []);

  useEffect(() => {
    if (!playing || index >= last) return;
    const id = setTimeout(
      () => {
        const next = Math.min(index + 1, last);
        setIndex(next);
        // Al llegar al veredicto la reproducción se detiene sola.
        if (next >= last) setPlaying(false);
      },
      reduce ? STEP_MS * 1.5 : STEP_MS,
    );
    return () => {
      clearTimeout(id);
    };
  }, [playing, index, last, reduce]);

  const current = EVENTS[index] ?? EVENTS[0];

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="grid grid-cols-1 border border-border bg-panel focus-visible:outline-offset-0 lg:grid-cols-[minmax(0,1fr)_18rem]"
    >
      <div className="min-w-0 border-b border-border lg:border-b-0 lg:border-r">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="flex items-center gap-3">
            <SignalBars
              tone={current.kind === 'candidate' ? 'candidate' : 'amber'}
              active={playing}
              bars={10}
            />
            <span className="label-mono text-text-3">
              {playing ? t('playing') : index === last ? t('ended') : t('paused')} · {current.time}
            </span>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                if (index >= last) setIndex(0);
                setPlaying((p) => !p);
              }}
            >
              {playing ? t('pause') : index >= last ? t('restart') : t('play')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setPlaying(false);
                setIndex((i) => Math.min(i + 1, last));
              }}
              disabled={index >= last}
            >
              {t('next')}
            </Button>
          </div>
        </div>
        {/* Región con scroll: enfocable para poder recorrerla con el teclado (WCAG 2.1.1). */}
        <ol
          aria-label={t('transcriptLabel')}
          tabIndex={0}
          className="max-h-[26rem] space-y-1 overflow-y-auto p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          {EVENTS.map((event, i) => {
            const style = KIND_STYLE[event.kind];
            const reached = i <= index;
            return (
              <li
                key={event.id}
                aria-current={i === index ? 'step' : undefined}
                className={cn(
                  // Lo que aún no llega se atenúa con color de texto tenue (AA), no con opacidad.
                  'grid grid-cols-[3.25rem_minmax(0,1fr)] gap-3 border-l-2 py-2 pl-3 transition-colors duration-200',
                  reached ? style.bar : 'border-dashed border-border',
                  i === index && 'bg-panel-raised',
                )}
              >
                <span className="font-mono text-xs tabular-nums text-text-3">{event.time}</span>
                <span className="min-w-0 space-y-0.5">
                  <span className={cn('label-mono block', reached ? style.label : 'text-text-3')}>
                    {t(`events.${event.id}.who`)}
                  </span>
                  <span className={cn('block text-sm', !reached && 'text-text-3')}>
                    {t(`events.${event.id}.text`)}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
        <p aria-live="polite" className="sr-only">
          {playing || index > 0
            ? `${current.time} ${t(`events.${current.id}.who`)}: ${t(`events.${current.id}.text`)}`
            : ''}
        </p>
      </div>
      <aside className="space-y-4 p-4" aria-label={t('summaryLabel')}>
        <div className="space-y-1">
          <p className="label-mono text-text-3">{t('candidate')}</p>
          <p className="font-condensed text-2xl font-semibold">{t('candidateName')}</p>
          <p className="text-sm text-text-2">{t('job')}</p>
        </div>
        <div className="space-y-1">
          <div className="flex justify-between font-mono text-xs">
            <span className="text-text-2">{t('progress')}</span>
            <span className="tabular-nums">
              {index + 1}/{EVENTS.length}
            </span>
          </div>
          <SegmentedMeter
            value={(index + 1) / EVENTS.length}
            segments={EVENTS.length}
            label={t('progressLabel', { n: index + 1, total: EVENTS.length })}
          />
        </div>
        <div className="space-y-1 border-t border-border pt-4">
          <p className="label-mono text-text-3">{t('verdictLabel')}</p>
          <p className="font-condensed text-4xl font-semibold tabular-nums">
            {index >= last ? '82' : '··'}
          </p>
          <p className={cn('label-mono', index >= last ? 'text-pass' : 'text-text-3')}>
            {index >= last ? `✓ ${t('verdict')}` : t('pending')}
          </p>
        </div>
        <p className="text-xs text-text-3">{t('fictional')}</p>
      </aside>
    </div>
  );
}
