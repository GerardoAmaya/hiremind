'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import type { GradeStatus } from '@hiremind/shared';
import {
  cn,
  SegmentedMeter,
  TerminalBlock,
  usePrefersReducedMotion,
  type TerminalEntry,
} from '@hiremind/ui';
import { tailLines } from '@/lib/challenge/challenge';
import { isLiveGrade, stepTrack, type GradeFamily, type StepState } from '@/lib/grading/grading';
import type { GradeProgressState } from './use-grade';

const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

const MARK: Record<StepState, { glyph: string; tone: string }> = {
  done: { glyph: '✓', tone: 'text-pass' },
  warn: { glyph: '!', tone: 'text-amber-text' },
  failed: { glyph: '✗', tone: 'text-fail' },
  active: { glyph: '›', tone: 'text-amber-text' },
  pending: { glyph: '·', tone: 'text-code-foreground/40' },
};

/** Glifo que gira en el paso activo; con movimiento reducido queda fijo. */
function Spinner() {
  const reduce = usePrefersReducedMotion();
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (reduce) return;
    const id = window.setInterval(() => {
      setFrame((f) => (f + 1) % SPINNER.length);
    }, 90);
    return () => {
      window.clearInterval(id);
    };
  }, [reduce]);
  return <span aria-hidden>{reduce ? '…' : SPINNER[frame]}</span>;
}

/**
 * "Terminal en vivo" de la calificación: a la izquierda los pasos que se van marcando, a la
 * derecha el registro de eventos de la API y la cola del log del runner (ya redactada).
 */
export function GradeTerminal({
  family,
  status,
  attempt,
  progress,
}: {
  family: GradeFamily;
  status: GradeStatus;
  attempt: number;
  progress: GradeProgressState;
}) {
  const t = useTranslations('grade.terminal');
  const effective = progress.status ?? status;
  const live = isLiveGrade(effective);
  const steps = useMemo(
    () => stepTrack(family, progress.events, effective),
    [family, progress.events, effective],
  );
  const done = steps.filter((s) => s.state === 'done' || s.state === 'warn').length;
  const active = steps.find((s) => s.state === 'active' || s.state === 'failed');

  const entries = useMemo<TerminalEntry[]>(() => {
    const list: TerminalEntry[] = [
      { id: 'cmd', kind: 'command', text: t('command', { attempt, family }) },
      ...progress.events.map<TerminalEntry>((e) => ({
        id: `e${e.seq}`,
        kind: e.level === 'error' ? 'fail' : e.level === 'warn' ? 'wait' : 'ok',
        text: `${t(`step.${e.step}`)} — ${e.message}`,
        meta: e.at.slice(11, 19),
      })),
    ];
    const tail = tailLines(progress.logTail, 40);
    if (tail) list.push({ id: 'tail', kind: 'output', text: tail });
    if (progress.events.length === 0 && live) {
      list.push({ id: 'waiting', kind: 'info', text: t('waiting') });
    }
    return list;
  }, [progress.events, progress.logTail, attempt, family, live, t]);

  return (
    <div
      data-theme="dark"
      className="grid grid-cols-1 gap-px border border-border bg-border lg:grid-cols-[17rem_minmax(0,1fr)]"
    >
      <div className="space-y-4 bg-code px-4 py-4 text-code-foreground">
        <div className="space-y-2">
          <p className="flex items-baseline justify-between font-mono text-[0.6875rem] uppercase tracking-[0.12em] text-code-foreground/70">
            <span>{t('steps')}</span>
            <span className="tabular-nums">
              {done}/{steps.length}
            </span>
          </p>
          <SegmentedMeter
            label={t('stepsMeter', { done, total: steps.length })}
            value={steps.length === 0 ? 0 : done / steps.length}
            segments={steps.length}
            tone={effective === 'FAILED' ? 'fail' : 'amber'}
          />
        </div>
        <ol aria-label={t('steps')} className="space-y-1.5 font-mono text-xs">
          {steps.map((s) => {
            const mark = MARK[s.state];
            return (
              <li
                key={s.step}
                aria-current={s.state === 'active' ? 'step' : undefined}
                className={cn(
                  'flex items-start gap-2',
                  s.state === 'pending' ? 'text-code-foreground/45' : 'text-code-foreground/90',
                )}
              >
                <span className={cn('w-3 shrink-0 text-center', mark.tone)}>
                  {s.state === 'active' ? <Spinner /> : <span aria-hidden>{mark.glyph}</span>}
                </span>
                <span className="min-w-0">
                  {t(`step.${s.step}`)}
                  <span className="sr-only"> · {t(`state.${s.state}`)}</span>
                </span>
              </li>
            );
          })}
        </ol>
        <p aria-live="polite" className="sr-only">
          {active ? t('announce', { step: t(`step.${active.step}`) }) : null}
        </p>
      </div>
      <TerminalBlock
        title={t('title', { attempt })}
        label={t('label')}
        entries={entries}
        live={live}
        liveLabel={t('live')}
        status={<span className="text-code-foreground/60">{t(`status.${effective}`)}</span>}
        className="border-0"
      />
    </div>
  );
}
