'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  HudFrame,
  MissionTimeline,
  SegmentedMeter,
  SignalBars,
  TerminalLog,
  usePrefersReducedMotion,
  type MissionStage,
} from '@hiremind/ui';

const STAGES = ['behavioral', 'challenge', 'grading', 'defense', 'report'] as const;
type Stage = (typeof STAGES)[number];
const TIMES: Record<Stage, string> = {
  behavioral: 'T+00:00',
  challenge: 'T+00:15',
  grading: 'T+01:15',
  defense: 'T+01:20',
  report: 'T+01:35',
};
/** Igual que la barra CSS hm-stage-progress (base.css). */
const AUTOPLAY_MS = 6000;

/**
 * "Mission timeline" de la landing: las 5 etapas de una entrevista como una línea de tiempo con
 * pestañas. Avanza sola mientras se ve (salvo con prefers-reduced-motion) y se detiene para
 * siempre en cuanto la persona interactúa.
 */
export function FlowTimeline() {
  const t = useTranslations('landing.flow');
  const reduce = usePrefersReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage>('behavioral');
  const [visible, setVisible] = useState(false);
  const [touched, setTouched] = useState(false);
  const playing = visible && !touched && !reduce;

  useEffect(() => {
    const node = rootRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setVisible(Boolean(entry?.isIntersecting));
      },
      { threshold: 0.35 },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    const id = setTimeout(() => {
      if (document.visibilityState === 'hidden') return;
      setStage((current) => STAGES[(STAGES.indexOf(current) + 1) % STAGES.length] ?? 'behavioral');
    }, AUTOPLAY_MS);
    return () => {
      clearTimeout(id);
    };
  }, [playing, stage]);

  const stages: MissionStage<Stage>[] = STAGES.map((value) => ({
    value,
    time: TIMES[value],
    label: t(`stages.${value}.label`),
    detail: t(`stages.${value}.detail`),
  }));

  return (
    <div
      ref={rootRef}
      onPointerDown={() => {
        setTouched(true);
      }}
      onKeyDown={() => {
        setTouched(true);
      }}
    >
      <MissionTimeline
        idPrefix="flow"
        label={t('label')}
        stages={stages}
        value={stage}
        onChange={setStage}
        playing={playing}
      >
        {/* key: al cambiar de etapa las animaciones CSS vuelven a empezar. */}
        <div key={stage} className="hm-stagger space-y-4">
          <StagePanel stage={stage} />
        </div>
      </MissionTimeline>
    </div>
  );
}

function PanelHead({ title, body }: { title: string; body: string }) {
  return (
    <div className="space-y-1">
      <h3 className="font-condensed text-2xl font-semibold leading-tight">{title}</h3>
      <p className="max-w-xl text-sm text-text-2">{body}</p>
    </div>
  );
}

function Code({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      data-theme="dark"
      className={`relative overflow-hidden border border-border bg-code font-mono text-xs leading-6 text-code-foreground ${className ?? ''}`}
    >
      {children}
    </div>
  );
}

function StagePanel({ stage }: { stage: Stage }) {
  const t = useTranslations('landing.flow');
  const head = <PanelHead title={t(`stages.${stage}.title`)} body={t(`stages.${stage}.body`)} />;

  if (stage === 'behavioral') {
    return (
      <>
        {head}
        <div className="grid gap-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
          <HudFrame className="flex aspect-square flex-col items-center justify-center gap-3 p-4">
            <AvatarGlyph />
            <SignalBars tone="amber" bars={10} />
          </HudFrame>
          <ol className="space-y-3 text-sm">
            <li className="border-l-2 border-amber pl-3">
              <p className="label-mono text-amber-text">{t('behavioral.interviewer')}</p>
              <p className="text-foreground">{t('behavioral.q')}</p>
            </li>
            <li className="border-l-2 border-candidate pl-3">
              <p className="label-mono text-candidate">{t('behavioral.candidate')}</p>
              <p className="text-text-2">{t('behavioral.a')}</p>
            </li>
            <li className="flex flex-wrap gap-2 font-mono text-[0.6875rem] text-text-3">
              <span className="border border-border px-2 py-0.5">
                STAR · {t('behavioral.star')}
              </span>
              <span className="border border-border px-2 py-0.5">{t('behavioral.latency')}</span>
              <span className="border border-border px-2 py-0.5">{t('behavioral.captions')}</span>
            </li>
          </ol>
        </div>
      </>
    );
  }

  if (stage === 'challenge') {
    const stories = [
      { id: 'HU-1', level: t('challenge.easy'), title: t('challenge.hu1') },
      { id: 'HU-2', level: t('challenge.medium'), title: t('challenge.hu2') },
      { id: 'HU-3', level: t('challenge.hard'), title: t('challenge.hu3') },
    ];
    return (
      <>
        {head}
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
          <ol className="divide-y divide-border border border-border">
            {stories.map((s) => (
              <li key={s.id} className="flex items-baseline gap-3 px-3 py-2.5 text-sm">
                <span className="font-mono text-xs text-amber-text">{s.id}</span>
                <span className="flex-1">{s.title}</span>
                <span className="label-mono text-text-3">{s.level}</span>
              </li>
            ))}
          </ol>
          <div className="flex flex-col justify-between gap-2 border border-border p-3">
            <span className="label-mono text-text-3">{t('challenge.clock')}</span>
            <span className="font-mono text-4xl tabular-nums">47:12</span>
          </div>
        </div>
        <TerminalLog
          label={t('challenge.pushLabel')}
          lines={[
            { id: 'p1', tag: 'git', text: 'push origin main · 3 commits', status: 'ok' },
            { id: 'p2', tag: 'hook', text: t('challenge.webhook'), status: 'ok' },
            { id: 'p3', tag: 'queue', text: t('challenge.queued'), status: 'wait' },
          ]}
        />
      </>
    );
  }

  if (stage === 'grading') {
    return (
      <>
        {head}
        <TerminalLog
          label={t('grading.terminalLabel')}
          prompt={t('grading.prompt')}
          lines={[
            { id: 'g1', tag: 'gha', text: t('grading.sandbox'), status: 'info' },
            { id: 'g2', tag: 'HU-1', text: 'acceptance 6/6', status: 'ok' },
            { id: 'g3', tag: 'HU-2', text: 'acceptance 5/5', status: 'ok' },
            {
              id: 'g4',
              tag: 'HU-3',
              text: `acceptance 3/4 · ${t('grading.failing')}`,
              status: 'fail',
            },
            { id: 'g5', tag: 'review', text: t('grading.review'), status: 'info' },
          ]}
        />
        <Code>
          <div className="border-b border-border px-3 py-1 text-code-foreground/60">
            src/orders/orders.service.ts
          </div>
          <div className="px-3">
            <div className="text-code-foreground/60">
              41 {'  '}const order = await this.repo.find(id);
            </div>
            <div className="bg-fail/10 text-fail">
              - 42 {'  '}await this.repo.save({'{ ...order, paid: true }'});
            </div>
            <div className="bg-pass/10 text-pass">
              + 42 {'  '}await this.tx.run(() =&gt; this.markPaid(order));
            </div>
          </div>
          <div className="border-t border-amber/40 bg-amber/10 px-3 py-2 text-code-foreground">
            <span className="text-amber-text">● {t('grading.severity')}</span>{' '}
            {t('grading.comment')}
          </div>
        </Code>
      </>
    );
  }

  if (stage === 'defense') {
    const lines = [
      'export function dedupe(events: Event[]) {',
      '  const seen = new Map<string, Event>();',
      '  for (const e of events) {',
      '    if (!seen.has(e.id)) seen.set(e.id, e);',
      '  }',
      '  return [...seen.values()];',
      '}',
    ];
    return (
      <>
        {head}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_12rem]">
          <Code className="py-2">
            {/* Banda del entrevistador: salta entre líneas como en la sala de defensa real. */}
            <span
              aria-hidden
              className="hm-follow absolute inset-x-0 top-2 h-6 border-l-2 border-amber bg-amber/15"
            />
            <ol className="relative">
              {lines.map((line, i) => (
                <li key={i} className="flex gap-3 whitespace-pre px-3">
                  <span className="w-4 text-right text-code-foreground/50">{i + 1}</span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </Code>
          <div className="space-y-3 border border-border p-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="label-mono text-amber-text">{t('defense.interviewer')}</span>
              <SignalBars tone="amber" bars={8} />
            </div>
            <p>{t('defense.q')}</p>
            <p className="label-mono text-text-3">{t('defense.follows')}</p>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {head}
      <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
        <HudFrame className="space-y-2 p-5">
          <p className="label-mono text-text-3">{t('report.score')}</p>
          <p className="font-condensed text-6xl font-semibold leading-none tabular-nums">82</p>
          <p className="label-mono text-pass">✓ {t('report.verdict')}</p>
        </HudFrame>
        <div className="space-y-3">
          {(['behavioral', 'challenge', 'review', 'defense'] as const).map((part, i) => (
            <div key={part} className="space-y-1">
              <div className="flex justify-between font-mono text-xs">
                <span className="text-text-2">{t(`report.parts.${part}`)}</span>
                <span className="tabular-nums">{[78, 86, 74, 88][i]}</span>
              </div>
              <SegmentedMeter
                value={([78, 86, 74, 88][i] ?? 0) / 100}
                segments={20}
                tone={i === 0 || i === 3 ? 'candidate' : 'amber'}
                label={`${t(`report.parts.${part}`)}: ${[78, 86, 74, 88][i]}`}
              />
            </div>
          ))}
          <p className="flex flex-wrap gap-2 font-mono text-[0.6875rem]">
            <span className="border border-candidate/60 px-2 py-0.5 text-candidate">
              ♪ 04:12 STAR
            </span>
            <span className="border border-amber/60 px-2 py-0.5 text-amber-text">
              orders.service.ts:42
            </span>
            <span className="border border-border px-2 py-0.5 text-text-2">
              {t('report.evidence')}
            </span>
          </p>
        </div>
      </div>
    </>
  );
}

/** Avatar estilizado en trazo (sin 3D en la carga inicial; el 3D real vive en la sala). */
export function AvatarGlyph({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      className={`size-16 text-amber-text ${className ?? ''}`}
    >
      <path d="M32 8c-9 0-15 7-15 16 0 6 2 10 5 13l-1 5h22l-1-5c3-3 5-7 5-13 0-9-6-16-15-16Z" />
      <path d="M24 26h6M34 26h6" strokeLinecap="square" />
      <path d="M28 34c2 1.5 6 1.5 8 0" />
      <path d="M14 58c2-8 9-12 18-12s16 4 18 12" />
      <path
        d="M8 24h4M52 24h4M10 18l3 2M54 18l-3 2"
        className="text-text-3"
        stroke="currentColor"
      />
    </svg>
  );
}
