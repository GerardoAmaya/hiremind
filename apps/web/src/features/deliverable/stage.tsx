'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import {
  Button,
  buttonVariants,
  cn,
  ConfirmDialog,
  CountdownClock,
  HudFrame,
  MonoLabel,
  Notice,
  SaveIndicator,
  type SaveState,
} from '@hiremind/ui';
import { CANDIDATE_HOME } from '@/lib/candidate/token';
import { useLocalTime } from '@/features/challenge/use-clock';

/**
 * Piezas comunes de las pantallas con plazo del candidato (entregable PRODUCT y RR. HH., CASE de
 * finanzas): encabezado enfocable, reglas con confirmación de inicio y el espacio de trabajo con
 * barra de misión (reloj, autoguardado, entrega), resumen de errores y dos columnas.
 */

export const WARN_SECONDS = 5 * 60;

export function StageHeader({
  titleId,
  label,
  title,
  tone = 'amber',
  children,
}: {
  titleId: string;
  label: string;
  title: string;
  tone?: 'amber' | 'fail' | 'pass' | 'candidate';
  children?: ReactNode;
}) {
  const toneClass = {
    amber: 'text-amber-text',
    fail: 'text-fail',
    pass: 'text-pass',
    candidate: 'text-candidate',
  }[tone];
  return (
    <div className="space-y-4">
      <MonoLabel className={cn('block', toneClass)}>{label}</MonoLabel>
      <h1
        id={titleId}
        tabIndex={-1}
        className="text-balance font-condensed text-3xl font-semibold leading-tight focus:outline-none sm:text-5xl"
      >
        {title}
      </h1>
      {children}
    </div>
  );
}

export function BackHome() {
  const t = useTranslations('deliverable');
  return (
    <Link href={CANDIDATE_HOME} className={buttonVariants({ variant: 'outline' })}>
      ← {t('back')}
    </Link>
  );
}

/** Reglas antes de empezar y botón con confirmación (el reloj arranca al confirmar). */
export function ReadyStage({
  titleId,
  label,
  title,
  lede,
  rulesTitle,
  rules,
  startLabel,
  startingLabel,
  confirm,
  onStart,
}: {
  titleId: string;
  label: string;
  title: string;
  lede: string;
  rulesTitle: string;
  rules: readonly string[];
  startLabel: string;
  startingLabel: string;
  confirm: { title: string; body: string; confirm: string; cancel: string };
  /** Devuelve el mensaje de error ya traducido, o null si arrancó. */
  onStart: () => Promise<string | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      setError(await onStart());
    } finally {
      setStarting(false);
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-10">
      <StageHeader titleId={titleId} label={label} title={title}>
        <p className="text-lg text-text-2">{lede}</p>
      </StageHeader>
      <section aria-labelledby="rules-title" className="space-y-3">
        <h2 id="rules-title" className="label-mono text-text-3">
          {rulesTitle}
        </h2>
        <ol className="divide-y divide-border border border-border bg-panel">
          {rules.map((rule, index) => (
            <li key={index} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-2 px-5 py-3.5">
              <span className="font-mono text-xs leading-6 text-amber-text">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="text-sm leading-6 text-text-2">{rule}</span>
            </li>
          ))}
        </ol>
      </section>
      <div className="space-y-4 border-t border-border pt-6">
        <div aria-live="polite">{error ? <Notice tone="fail">{error}</Notice> : null}</div>
        <Button
          size="lg"
          className="w-full sm:w-auto"
          loading={starting}
          onClick={() => {
            setConfirming(true);
          }}
        >
          {starting ? startingLabel : startLabel} →
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={confirm.title}
        confirmLabel={confirm.confirm}
        cancelLabel={confirm.cancel}
        busy={starting}
        onConfirm={() => void start()}
        onCancel={() => {
          setConfirming(false);
        }}
      >
        {confirm.body}
      </ConfirmDialog>
    </div>
  );
}

export interface ErrorTarget {
  readonly key: string;
  readonly href: string;
  readonly label: string;
  readonly message: string | undefined;
}

/**
 * Espacio de trabajo con plazo: título, barra de misión fija (reloj o "se acabó el tiempo",
 * autoguardado, acciones extra y entrega), avisos, resumen de errores enlazado a cada campo y dos
 * columnas: el caso (izquierda, con scroll propio) y el editor.
 */
export function WorkspaceShell({
  titleId,
  label,
  title,
  deadlineAt,
  seconds,
  timeUp,
  saveState,
  savedAt,
  submitting,
  onSubmit,
  restored,
  submitError,
  errorTargets,
  asideLabel,
  aside,
  toolbar,
  confirm,
  children,
}: {
  titleId: string;
  label: string;
  title: string;
  deadlineAt: string | null;
  seconds: number | null;
  timeUp: boolean;
  saveState: SaveState;
  savedAt: string | null;
  submitting: boolean;
  onSubmit: () => void;
  restored: boolean;
  submitError: string | null;
  errorTargets: readonly ErrorTarget[];
  asideLabel: string;
  aside: ReactNode;
  toolbar?: ReactNode;
  confirm: {
    open: boolean;
    title: string;
    body: string;
    confirmLabel: string;
    cancelLabel: string;
    onConfirm: () => void;
    onCancel: () => void;
  };
  children: ReactNode;
}) {
  const t = useTranslations('deliverable.progress');
  const local = useLocalTime();
  const saveLabel =
    saveState === 'saved' && savedAt
      ? t('save.saved', { time: local.timeWithSeconds(savedAt) })
      : t(`save.${saveState}`);

  return (
    <div className="space-y-6 lg:mx-[calc(50%-50vw+1rem)]">
      <div className="mx-auto max-w-[96rem] space-y-6">
        <StageHeader titleId={titleId} label={label} title={title} tone="candidate" />

        {/* Barra de misión: reloj, autoguardado y entrega siempre a la vista. */}
        <HudFrame className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-4 bg-panel px-5 py-3">
          {timeUp ? (
            <div className="space-y-1">
              <p className="font-condensed text-2xl font-semibold text-amber-text">
                {t('timeUp.title')}
              </p>
              <p className="text-sm text-text-2">{t('timeUp.body')}</p>
            </div>
          ) : (
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <CountdownClock
                seconds={seconds}
                warnAt={WARN_SECONDS}
                label={t('timeLeft')}
                warnLabel={t('lastMinutes')}
              />
              {deadlineAt ? (
                <span className="font-mono text-xs text-text-3">
                  {t('deadline', { time: local.time(deadlineAt) })}
                </span>
              ) : null}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4">
            <SaveIndicator
              state={timeUp ? 'locked' : saveState}
              label={timeUp ? t('save.locked') : saveLabel}
            />
            {toolbar}
            {timeUp ? null : (
              <Button loading={submitting} onClick={onSubmit}>
                {submitting ? t('submitting') : t('submit')}
              </Button>
            )}
          </div>
        </HudFrame>

        {restored ? <Notice tone="info">{t('restored')}</Notice> : null}
        <div aria-live="polite">
          {submitError ? <Notice tone="fail">{submitError}</Notice> : null}
        </div>

        {errorTargets.length > 0 ? (
          <div
            id="deliverable-errors"
            tabIndex={-1}
            role="alert"
            className="space-y-2 border border-fail/60 bg-panel p-4 focus:outline-none"
          >
            <p className="font-medium text-fail">{t('errorsTitle', { n: errorTargets.length })}</p>
            <ul className="space-y-1 text-sm">
              {errorTargets.map((target) => (
                <li key={target.key}>
                  <a
                    href={target.href}
                    className="text-text-2 underline underline-offset-4 hover:text-foreground"
                  >
                    {target.label}
                  </a>
                  <span className="text-text-3"> — {target.message}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <aside
            aria-label={asideLabel}
            tabIndex={0}
            className="space-y-8 focus-visible:outline-2 lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto lg:pr-4"
          >
            {aside}
          </aside>
          <div className="min-w-0">{children}</div>
        </div>
      </div>

      <ConfirmDialog
        open={confirm.open}
        title={confirm.title}
        confirmLabel={confirm.confirmLabel}
        cancelLabel={confirm.cancelLabel}
        busy={submitting}
        onConfirm={confirm.onConfirm}
        onCancel={confirm.onCancel}
      >
        {confirm.body}
      </ConfirmDialog>
    </div>
  );
}

/** Lleva el foco al resumen de errores en el siguiente cuadro. */
export function focusErrors() {
  requestAnimationFrame(() => document.getElementById('deliverable-errors')?.focus());
}
