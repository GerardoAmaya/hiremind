'use client';

import { useMessages, useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { z } from 'zod';
import {
  HudFrame,
  MissionTimeline,
  SegmentedControl,
  SegmentedMeter,
  SignalBars,
  TerminalLog,
  usePrefersReducedMotion,
  type MissionStage,
  type TerminalLine,
} from '@hiremind/ui';
import { SpokenText, useSpokenLines } from './hero-conversation';
import { LuciaLoop } from './lucia-loop';

const STAGES = ['behavioral', 'challenge', 'grading', 'defense', 'report'] as const;
type Stage = (typeof STAGES)[number];
const TIMES: Record<Stage, string> = {
  behavioral: 'T+00:00',
  challenge: 'T+00:15',
  grading: 'T+01:15',
  defense: 'T+01:20',
  report: 'T+01:35',
};
/** Los mismos seis roles que admite una vacante; cambian las etapas 02 a 05. */
const ROLES = ['engineering', 'qa', 'product', 'accounting', 'audit', 'hr'] as const;
type Role = (typeof ROLES)[number];

const text = z.string().min(1).max(200);
// Los mensajes solo guardan texto (lo exige messages.test): el puntaje se convierte aquí.
const score = z
  .string()
  .regex(/^\d{1,3}$/)
  .transform(Number)
  .pipe(z.number().max(100));
const logLine = z.object({ tag: text, text, status: z.enum(['ok', 'wait', 'fail', 'info']) });
const head = { label: text, detail: text, title: text, body: z.string().min(1).max(300) };
/**
 * Contenido de un rol (messages: landing.flow.byRole.<rol>). Se lee crudo (useMessages) porque las
 * líneas de código llevan llaves que el formato ICU interpretaría; el esquema protege la forma.
 */
const roleContentSchema = z.object({
  challenge: z.object({
    ...head,
    tasks: z
      .array(z.object({ id: text, title: text, level: z.enum(['easy', 'medium', 'hard']) }))
      .length(3),
    log: z.array(logLine).length(3),
  }),
  grading: z.object({
    ...head,
    log: z.array(logLine).length(5),
    artifact: z.object({ file: text, context: text, removed: text, added: text }),
    severity: z.enum(['low', 'medium', 'high']),
    comment: text,
  }),
  defense: z.object({ ...head, interviewer: text, q: text, lines: z.array(z.string()).length(7) }),
  report: z.object({
    challenge: text,
    review: text,
    scores: z.array(score).length(4),
    score,
    verdict: z.enum(['hire', 'unsure']),
    audio: text,
    artifact: text,
  }),
});
type RoleContent = z.infer<typeof roleContentSchema>;

function toLines(prefix: string, log: RoleContent['challenge']['log']): TerminalLine[] {
  return log.map((line, i) => ({ id: `${prefix}${i}`, ...line }));
}

/** Igual que la barra CSS hm-stage-progress (base.css). */
const AUTOPLAY_MS = 6000;
/**
 * La etapa conductual dura un bucle completo del video de Lucía (10 s) y un respiro para leer la
 * respuesta: igual que .hm-stage-progress-long.
 */
const LONG_STAGE: Stage = 'behavioral';
const LONG_AUTOPLAY_MS = 11_000;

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
  const [role, setRole] = useState<Role>('engineering');
  const messages = useMessages();
  const raw: unknown = messages.landing.flow.byRole[role];
  // Mensajes del repo: si la forma no cuadra es un error de programación y debe verse en tests.
  const content = useMemo(() => roleContentSchema.parse(raw), [raw]);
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
    const id = setTimeout(
      () => {
        if (document.visibilityState === 'hidden') return;
        setStage(
          (current) => STAGES[(STAGES.indexOf(current) + 1) % STAGES.length] ?? 'behavioral',
        );
      },
      stage === LONG_STAGE ? LONG_AUTOPLAY_MS : AUTOPLAY_MS,
    );
    return () => {
      clearTimeout(id);
    };
  }, [playing, stage]);

  const stages: MissionStage<Stage>[] = STAGES.map((value) => {
    const own = value === 'behavioral' || value === 'report';
    return {
      value,
      time: TIMES[value],
      label: own ? t(`stages.${value}.label`) : content[value].label,
      detail: own ? t(`stages.${value}.detail`) : content[value].detail,
      long: value === LONG_STAGE,
    };
  });

  return (
    <div ref={rootRef} className="space-y-4">
      {/* Fuera del área que detiene el autoplay: cambiar de rol salta al reto y sigue corriendo. */}
      <div className="overflow-x-auto">
        <SegmentedControl
          name="flow-role"
          legend={t('roleLegend')}
          size="sm"
          value={role}
          onChange={(next) => {
            setRole(next);
            setStage('challenge');
          }}
          options={ROLES.map((value) => ({ value, label: t(`roles.${value}`) }))}
          className="min-w-max"
        />
      </div>
      <div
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
          <div key={`${role}-${stage}`} className="hm-stagger space-y-4">
            <StagePanel stage={stage} role={content} />
          </div>
        </MissionTimeline>
      </div>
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

function StagePanel({ stage, role }: { stage: Stage; role: RoleContent }) {
  const t = useTranslations('landing.flow');

  if (stage === 'behavioral' || stage === 'report') {
    const head = <PanelHead title={t(`stages.${stage}.title`)} body={t(`stages.${stage}.body`)} />;
    return (
      <>
        {head}
        {stage === 'behavioral' ? <BehavioralStage /> : <ReportStage role={role} />}
      </>
    );
  }

  const content = role[stage];
  const head = <PanelHead title={content.title} body={content.body} />;

  if (stage === 'challenge') {
    const { tasks, log } = role.challenge;
    return (
      <>
        {head}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
          <ol className="divide-y divide-border border border-border">
            {tasks.map((task) => (
              <li key={task.id} className="flex items-baseline gap-3 px-3 py-2.5 text-sm">
                <span className="font-mono text-xs text-amber-text">{task.id}</span>
                <span className="flex-1">{task.title}</span>
                <span className="label-mono text-text-3">{t(`challenge.${task.level}`)}</span>
              </li>
            ))}
          </ol>
          <div className="flex flex-col justify-between gap-2 border border-border p-3">
            <span className="label-mono text-text-3">{t('challenge.clock')}</span>
            <span className="font-mono text-4xl tabular-nums">47:12</span>
          </div>
        </div>
        <TerminalLog label={t('challenge.pushLabel')} lines={toLines('c', log)} />
      </>
    );
  }

  if (stage === 'grading') {
    const { log, artifact, severity, comment } = role.grading;
    return (
      <>
        {head}
        <TerminalLog
          label={t('grading.terminalLabel')}
          prompt={t('grading.prompt')}
          lines={toLines('g', log)}
        />
        <Code>
          <div className="border-b border-border px-3 py-1 text-code-foreground/60">
            {artifact.file}
          </div>
          <div className="overflow-x-auto px-3">
            <div className="whitespace-pre text-code-foreground/60">{artifact.context}</div>
            <div className="whitespace-pre bg-fail/10 text-fail">{artifact.removed}</div>
            <div className="whitespace-pre bg-pass/10 text-pass">{artifact.added}</div>
          </div>
          <div className="border-t border-amber/40 bg-amber/10 px-3 py-2 text-code-foreground">
            <span className="text-amber-text">● {t(`grading.severities.${severity}`)}</span>{' '}
            {comment}
          </div>
        </Code>
      </>
    );
  }

  const { lines, interviewer, q } = role.defense;
  return (
    <>
      {head}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_12rem]">
        <Code className="py-2">
          {/* Banda del entrevistador: salta entre líneas como en la sala de defensa real. */}
          <span
            aria-hidden
            className="hm-follow absolute inset-x-0 top-2 h-6 border-l-2 border-amber bg-amber/15"
          />
          <ol className="relative overflow-x-auto">
            {lines.map((line, i) => (
              <li key={i} className="flex gap-3 whitespace-pre px-3">
                <span className="w-4 shrink-0 text-right text-code-foreground/50">{i + 1}</span>
                <span>{line}</span>
              </li>
            ))}
          </ol>
        </Code>
        <div className="space-y-3 border border-border p-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="label-mono text-amber-text">{interviewer}</span>
            <SignalBars tone="amber" bars={8} />
          </div>
          <p>{q}</p>
          <p className="label-mono text-text-3">{t('defense.follows')}</p>
        </div>
      </div>
    </>
  );
}

function ReportStage({ role }: { role: RoleContent }) {
  const t = useTranslations('landing.flow');
  const { report } = role;
  const parts = [
    { key: 'behavioral', label: t('report.parts.behavioral'), tone: 'candidate' },
    { key: 'challenge', label: report.challenge, tone: 'amber' },
    { key: 'review', label: report.review, tone: 'amber' },
    { key: 'defense', label: t('report.parts.defense'), tone: 'candidate' },
  ] as const;
  const hire = report.verdict === 'hire';
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
      <HudFrame className="space-y-2 p-5">
        <p className="label-mono text-text-3">{t('report.score')}</p>
        <p className="font-condensed text-6xl font-semibold leading-none tabular-nums">
          {report.score}
        </p>
        <p className={hire ? 'label-mono text-pass' : 'label-mono text-amber-text'}>
          {hire ? '✓' : '?'} {t(`report.verdicts.${report.verdict}`)}
        </p>
      </HudFrame>
      <div className="space-y-3">
        {parts.map((part, i) => {
          const score = report.scores[i] ?? 0;
          return (
            <div key={part.key} className="space-y-1">
              <div className="flex justify-between font-mono text-xs">
                <span className="text-text-2">{part.label}</span>
                <span className="tabular-nums">{score}</span>
              </div>
              <SegmentedMeter
                value={score / 100}
                segments={20}
                tone={part.tone}
                label={`${part.label}: ${score}`}
              />
            </div>
          );
        })}
        <p className="flex flex-wrap gap-2 font-mono text-[0.6875rem]">
          <span className="border border-candidate/60 px-2 py-0.5 text-candidate">
            ♪ {report.audio} {t('report.audio')}
          </span>
          <span className="border border-amber/60 px-2 py-0.5 text-amber-text">
            {report.artifact}
          </span>
          <span className="border border-border px-2 py-0.5 text-text-2">
            {t('report.evidence')}
          </span>
        </p>
      </div>
    </div>
  );
}

/** Etapa conductual: Lucía pregunta y la candidata responde palabra por palabra, al ritmo del video. */
function BehavioralStage() {
  const t = useTranslations('landing.flow');
  const { onTime, questionWords, answerWords, q, a } = useSpokenLines(
    t('behavioral.q'),
    t('behavioral.a'),
  );
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
      <LuciaLoop bars={10} className="w-36" frameClassName="w-full" onTime={onTime} />
      <ol className="space-y-3 text-sm">
        <li className="border-l-2 border-amber pl-3">
          <p className="label-mono text-amber-text">{t('behavioral.interviewer')}</p>
          <p className="text-foreground">
            <SpokenText words={questionWords} shown={q} />
          </p>
        </li>
        <li className="border-l-2 border-candidate pl-3">
          <p className="label-mono text-candidate">{t('behavioral.candidate')}</p>
          <p className="text-text-2">
            <SpokenText words={answerWords} shown={a} />
          </p>
        </li>
        <li className="flex flex-wrap gap-2 font-mono text-[0.6875rem] text-text-3">
          <span className="border border-border px-2 py-0.5">{t('behavioral.followUp')}</span>
          <span className="border border-border px-2 py-0.5">{t('behavioral.latency')}</span>
          <span className="border border-border px-2 py-0.5">{t('behavioral.captions')}</span>
        </li>
      </ol>
    </div>
  );
}
