'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { jobDraftRequestSchema, type JobDraft, type Locale } from '@hiremind/shared';
import {
  Button,
  Notice,
  StatusIndicator,
  TerminalLog,
  TextArea,
  type TerminalLine,
} from '@hiremind/ui';
import { hiringApi } from '@/lib/api/hiring';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { useApiErrorText } from '@/features/auth/use-form';

type Phase =
  | { kind: 'idle' }
  | { kind: 'working'; startedAt: number }
  | { kind: 'done'; ms: number; fields: number }
  | { kind: 'error'; code: ApiErrorCode; ms: number };

const BRIEF_MAX = 2000;

/**
 * Asistente de IA del paso 1: la persona describe el puesto y POST jobs/draft devuelve título,
 * descripción, nivel, stack y plantilla validados con Zod. La terminal muestra lo que de verdad pasa
 * (petición, espera con cronómetro, validación, campos rellenados): nada de pasos inventados.
 */
export function JobAssistant({
  orgId,
  language,
  onDraft,
}: {
  orgId: string;
  language: Locale;
  onDraft: (draft: JobDraft) => void;
}) {
  const t = useTranslations('jobWizard.assistant');
  const apiErrorText = useApiErrorText();
  const [brief, setBrief] = useState('');
  const [briefError, setBriefError] = useState<string | undefined>();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [elapsed, setElapsed] = useState(0);
  const controller = useRef<AbortController | null>(null);

  // Cronómetro visible mientras el modelo trabaja.
  useEffect(() => {
    if (phase.kind !== 'working') return;
    const id = window.setInterval(() => {
      setElapsed(Date.now() - phase.startedAt);
    }, 100);
    return () => {
      window.clearInterval(id);
    };
  }, [phase]);

  // Si se sale del asistente, se cancela la petición en vuelo.
  useEffect(() => () => controller.current?.abort(), []);

  const run = async () => {
    const parsed = jobDraftRequestSchema.safeParse({ brief, language });
    if (!parsed.success) {
      setBriefError(t('briefInvalid', { min: 10, max: BRIEF_MAX }));
      document.getElementById('job-brief')?.focus();
      return;
    }
    setBriefError(undefined);
    controller.current?.abort();
    const ac = new AbortController();
    controller.current = ac;
    const startedAt = Date.now();
    setElapsed(0);
    setPhase({ kind: 'working', startedAt });
    try {
      const draft = await hiringApi.draftJob(orgId, parsed.data, ac.signal);
      onDraft(draft);
      setPhase({ kind: 'done', ms: Date.now() - startedAt, fields: 5 });
    } catch (error) {
      if (ac.signal.aborted) return;
      setPhase({
        kind: 'error',
        code: isApiError(error) ? error.code : 'internal',
        ms: Date.now() - startedAt,
      });
    }
  };

  const seconds = (ms: number) => (ms / 1000).toFixed(1);
  const lines: TerminalLine[] = [];
  if (phase.kind !== 'idle') {
    lines.push({
      id: 'req',
      tag: 'req',
      text: t('log.request', { chars: brief.trim().length, language: language.toUpperCase() }),
      status: 'ok',
    });
  }
  if (phase.kind === 'working') {
    lines.push({
      id: 'ai',
      tag: 'ai',
      text: t('log.waiting', { s: seconds(elapsed) }),
      status: 'wait',
    });
  }
  if (phase.kind === 'done') {
    lines.push(
      { id: 'ai', tag: 'ai', text: t('log.answered', { s: seconds(phase.ms) }), status: 'ok' },
      { id: 'zod', tag: 'zod', text: t('log.validated'), status: 'ok' },
      { id: 'form', tag: 'form', text: t('log.filled', { n: phase.fields }), status: 'ok' },
    );
  }
  if (phase.kind === 'error') {
    const quota = phase.code === 'quota_exceeded' || phase.code === 'rate_limited';
    lines.push({
      id: 'ai',
      tag: 'ai',
      text: quota ? t('log.quota') : t('log.failed', { s: seconds(phase.ms) }),
      status: 'fail',
    });
  }

  const working = phase.kind === 'working';

  return (
    <section
      aria-labelledby="assistant-title"
      className="space-y-4 border border-border bg-panel p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 id="assistant-title" className="font-condensed text-xl font-semibold">
          {t('title')}
        </h3>
        <StatusIndicator
          tone={working ? 'amber' : phase.kind === 'error' ? 'fail' : 'pass'}
          live={working}
          label={working ? t('statusWorking') : t('statusReady')}
          className="text-text-2"
        />
      </div>
      <p className="text-sm text-text-2">{t('lede')}</p>

      <TextArea
        id="job-brief"
        label={t('brief')}
        placeholder={t('briefPlaceholder')}
        value={brief}
        maxLength={BRIEF_MAX}
        rows={5}
        error={briefError}
        disabled={working}
        onChange={(event) => {
          setBrief(event.target.value);
          setBriefError(undefined);
        }}
        aside={
          <span className="font-mono text-[0.6875rem] tabular-nums text-text-3">
            {brief.length}/{BRIEF_MAX}
          </span>
        }
      />

      <Button onClick={() => void run()} loading={working} variant="outline" className="w-full">
        {working ? t('working') : phase.kind === 'done' ? t('again') : t('run')}
      </Button>

      {lines.length > 0 ? (
        <div aria-live="polite">
          <TerminalLog
            label={t('logLabel')}
            lines={lines}
            animated={false}
            prompt={working ? t('log.prompt') : undefined}
            className="border border-border p-3"
          />
        </div>
      ) : null}

      {phase.kind === 'error' ? (
        <Notice tone={phase.code === 'quota_exceeded' ? 'warn' : 'fail'}>
          {phase.code === 'quota_exceeded'
            ? t('quota')
            : phase.code === 'rate_limited'
              ? t('rateLimited')
              : apiErrorText(phase.code)}
          <span className="mt-1 block text-text-2">{t('manualFallback')}</span>
        </Notice>
      ) : null}
      {phase.kind === 'done' ? <Notice tone="pass">{t('done')}</Notice> : null}
    </section>
  );
}
