'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CandidateDeliverable } from '@hiremind/shared';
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
  Skeleton,
} from '@hiremind/ui';
import { candidateApi } from '@/lib/api/candidate';
import {
  deliverableApi,
  deliverableErrorKind,
  type DeliverableErrorKind,
} from '@/lib/api/deliverable';
import { CANDIDATE_HOME } from '@/lib/candidate/token';
import { secondsUntil } from '@/lib/challenge/challenge';
import {
  clearBackup,
  fromDraft,
  readBackup,
  safeStorage,
  shouldRestore,
  toDraft,
  validateDeliverable,
  writeBackup,
  type DeliverableErrors,
  type EditorState,
} from '@/lib/deliverable/deliverable';
import { ProductCase, RubricWeights } from '@/features/challenge/product-case';
import { useLocalTime, useNow } from '@/features/challenge/use-clock';
import { DeliverableEditor, useIssueText } from './deliverable-editor';
import { DeliverableSummary } from './deliverable-summary';
import { useAutosave } from './use-autosave';

type Load =
  | { status: 'loading' }
  | { status: 'invalid' }
  | { status: 'error'; kind: DeliverableErrorKind }
  /** 404 (sin ronda de reto todavía) se muestra igual que LOCKED. */
  | { status: 'ready'; deliverable: CandidateDeliverable | null; scope: string };

const WARN_SECONDS = 5 * 60;

/**
 * Entregable del candidato (retos DELIVERABLE, plantilla PRODUCT): reglas -> editor con el caso a
 * la izquierda, autoguardado y reloj -> entrega. El plazo lo controla el servidor: un 409 al
 * guardar significa que venció y la pantalla pasa a solo lectura.
 */
export function CandidateDeliverableView() {
  const t = useTranslations('deliverable');
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    // La copia local se guarda por entrevista; si no se puede leer, por la hora de inicio.
    const interviewId = candidateApi
      .current(controller.signal)
      .then((home) => home.interviewId)
      .catch(() => null);
    Promise.all([deliverableApi.current(controller.signal), interviewId])
      .then(([deliverable, id]) => {
        setLoad({
          status: 'ready',
          deliverable,
          scope: id ?? deliverable.startedAt ?? 'current',
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const kind = deliverableErrorKind(error);
        if (kind === 'session') {
          setLoad({ status: 'invalid' });
          return;
        }
        if (kind === 'not_found') {
          setLoad({ status: 'ready', deliverable: null, scope: 'current' });
          return;
        }
        setLoad((prev) => (prev.status === 'ready' ? { ...prev } : { status: 'error', kind }));
      });
    return () => {
      controller.abort();
    };
  }, [nonce]);

  // Al cambiar de etapa, el foco va al título nuevo.
  const lastStatus = useRef<string | null>(null);
  const viewKey = load.status === 'ready' ? (load.deliverable?.status ?? 'LOCKED') : null;
  useEffect(() => {
    if (!viewKey) return;
    if (lastStatus.current && lastStatus.current !== viewKey) {
      document.getElementById('deliverable-title')?.focus();
    }
    lastStatus.current = viewKey;
  }, [viewKey]);

  if (load.status === 'loading') {
    return (
      <div className="space-y-6" aria-busy="true">
        <p role="status" className="label-mono text-text-3">
          {t('loading')}
        </p>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (load.status === 'invalid') {
    return (
      <Header label={t('invalid.label')} title={t('invalid.title')} tone="fail">
        <p className="text-text-2">{t('invalid.body')}</p>
      </Header>
    );
  }
  if (load.status === 'error') {
    return (
      <div className="space-y-4">
        <Notice tone="fail">{t(`errors.${load.kind}`)}</Notice>
        <Button
          variant="outline"
          onClick={() => {
            setLoad({ status: 'loading' });
            setNonce((n) => n + 1);
          }}
        >
          {t('retry')}
        </Button>
      </div>
    );
  }

  const { deliverable, scope } = load;
  const update = (next: CandidateDeliverable) => {
    setLoad({ status: 'ready', deliverable: next, scope });
  };
  const refresh = () => {
    setNonce((n) => n + 1);
  };
  const lost = () => {
    setLoad({ status: 'invalid' });
  };

  if (!deliverable || deliverable.status === 'LOCKED') {
    return (
      <Header label={t('locked.label')} title={t('locked.title')}>
        <p className="text-lg text-text-2">{t('locked.body')}</p>
        <BackHome />
      </Header>
    );
  }
  if (deliverable.status === 'READY') {
    return <ReadyView deliverable={deliverable} onUpdate={update} onSessionLost={lost} />;
  }
  if (deliverable.status === 'IN_PROGRESS') {
    if (!deliverable.case) {
      return <Notice tone="fail">{t('errors.generic')}</Notice>;
    }
    return (
      <Workspace
        key={deliverable.startedAt ?? 'ws'}
        deliverable={deliverable}
        scope={scope}
        onUpdate={update}
        onRefresh={refresh}
        onSessionLost={lost}
      />
    );
  }
  return <SubmittedView deliverable={deliverable} />;
}

function Header({
  label,
  title,
  tone = 'amber',
  children,
}: {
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
        id="deliverable-title"
        tabIndex={-1}
        className="text-balance font-condensed text-3xl font-semibold leading-tight focus:outline-none sm:text-5xl"
      >
        {title}
      </h1>
      {children}
    </div>
  );
}

function BackHome() {
  const t = useTranslations('deliverable');
  return (
    <Link href={CANDIDATE_HOME} className={buttonVariants({ variant: 'outline' })}>
      ← {t('back')}
    </Link>
  );
}

function ReadyView({
  deliverable,
  onUpdate,
  onSessionLost,
}: {
  deliverable: CandidateDeliverable;
  onUpdate: (next: CandidateDeliverable) => void;
  onSessionLost: () => void;
}) {
  const t = useTranslations('deliverable.ready');
  const te = useTranslations('deliverable.errors');
  const minutes = deliverable.durationMinutes;
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<DeliverableErrorKind | null>(null);
  const rules = [
    t('rules.timer', { minutes }),
    t('rules.case'),
    t('rules.autosave'),
    t('rules.deadline'),
    t('rules.defense'),
  ];

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      onUpdate(await deliverableApi.start());
    } catch (e) {
      const kind = deliverableErrorKind(e);
      if (kind === 'session') onSessionLost();
      else setError(kind);
    } finally {
      setStarting(false);
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-10">
      <Header label={t('label')} title={t('title')}>
        <p className="text-lg text-text-2">{t('lede', { minutes })}</p>
      </Header>
      <section aria-labelledby="rules-title" className="space-y-3">
        <h2 id="rules-title" className="label-mono text-text-3">
          {t('rulesTitle')}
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
        <div aria-live="polite">{error ? <Notice tone="fail">{te(error)}</Notice> : null}</div>
        <Button
          size="lg"
          className="w-full sm:w-auto"
          loading={starting}
          onClick={() => {
            setConfirming(true);
          }}
        >
          {starting ? t('starting') : t('start')} →
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={t('confirm.title')}
        confirmLabel={t('confirm.confirm')}
        cancelLabel={t('confirm.cancel')}
        busy={starting}
        onConfirm={() => void start()}
        onCancel={() => {
          setConfirming(false);
        }}
      >
        {t('confirm.body', { minutes })}
      </ConfirmDialog>
    </div>
  );
}

/** Etiqueta legible e id del campo para cada error (resumen de errores con enlaces). */
function errorTargets(
  errors: DeliverableErrors,
  state: EditorState,
  labels: { story: (n: number) => string; field: (key: string) => string },
): { key: string; href: string; label: string }[] {
  return Object.keys(errors).map((key) => {
    const parts = key.split('.');
    if (parts[0] === 'stories' && parts.length > 1) {
      const index = Number(parts[1]);
      const story = state.stories[index];
      const rest = parts.slice(2);
      let target = 'title';
      if (rest[0] === 'narrative') target = 'narrative';
      if (rest[0] === 'criteria') target = `c${rest[1] ?? '0'}-${rest[2] ?? 'given'}`;
      return {
        key,
        href: story ? `#story-${story.id}-${target}` : '#stories-title',
        label: `${labels.story(index + 1)} · ${labels.field(rest[0] ?? 'title')}`,
      };
    }
    if (key === 'stories') return { key, href: '#stories-title', label: labels.field('stories') };
    return { key, href: `#field-${key}`, label: labels.field(key) };
  });
}

function Workspace({
  deliverable,
  scope,
  onUpdate,
  onRefresh,
  onSessionLost,
}: {
  deliverable: CandidateDeliverable;
  scope: string;
  onUpdate: (next: CandidateDeliverable) => void;
  onRefresh: () => void;
  onSessionLost: () => void;
}) {
  const t = useTranslations('deliverable.progress');
  const te = useTranslations('deliverable.errors');
  const tf = useTranslations('deliverable.fields');
  const issue = useIssueText();
  const local = useLocalTime();
  const caseData = deliverable.case;

  // La copia local manda solo si es más nueva que lo guardado en el servidor.
  const [initial] = useState(() => {
    const backup = readBackup(safeStorage(), scope);
    const restore = backup !== null && shouldRestore(backup, deliverable.savedAt);
    return {
      editor: restore ? fromDraft(backup.draft) : fromDraft(deliverable.draft),
      restored: restore,
    };
  });
  const [editor, setEditor] = useState<EditorState>(initial.editor);
  // Con copia restaurada, la versión arranca "sucia" para que el autoguardado la suba.
  const [version, setVersion] = useState(initial.restored ? 1 : 0);
  const [locked, setLocked] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<DeliverableErrorKind | null>(null);

  const now = useNow(!locked);
  const seconds = secondsUntil(deliverable.deadlineAt, now);
  const timeUp = locked || seconds === 0;

  const autosave = useAutosave({
    value: editor,
    version,
    savedVersion: 0,
    initialSavedAt: deliverable.savedAt,
    enabled: !timeUp,
    save: (value) => deliverableApi.saveDraft(toDraft(value)),
    onConflict: () => {
      setLocked(true);
    },
    onSessionLost,
  });

  // Al vencer, una sola consulta para ver si el servidor ya cerró la entrega.
  const refreshed = useRef(false);
  useEffect(() => {
    if (!timeUp || refreshed.current) return;
    refreshed.current = true;
    const id = setTimeout(onRefresh, 2_000);
    return () => {
      clearTimeout(id);
    };
  }, [timeUp, onRefresh]);

  const change = (next: EditorState) => {
    if (timeUp) return;
    setEditor(next);
    setVersion((v) => v + 1);
    writeBackup(safeStorage(), scope, { editedAt: new Date().toISOString(), draft: toDraft(next) });
  };

  const validation = validateDeliverable(editor);
  const errors: DeliverableErrors = attempted && !validation.ok ? validation.errors : {};
  const targets = errorTargets(errors, editor, {
    story: (n) => tf('story', { n }),
    field: (key) => tf(key in FIELD_KEYS ? (key as FieldKey) : 'other'),
  });

  const askSubmit = () => {
    setAttempted(true);
    setSubmitError(null);
    if (!validation.ok) {
      requestAnimationFrame(() => document.getElementById('deliverable-errors')?.focus());
      return;
    }
    setConfirming(true);
  };

  const submit = async () => {
    if (!validation.ok) return;
    setSubmitting(true);
    try {
      const next = await deliverableApi.submit(validation.data);
      clearBackup(safeStorage(), scope);
      onUpdate(next);
    } catch (e) {
      const kind = deliverableErrorKind(e);
      if (kind === 'conflict') setLocked(true);
      else if (kind === 'session') onSessionLost();
      else setSubmitError(kind);
    } finally {
      setSubmitting(false);
      setConfirming(false);
    }
  };

  const saveLabel =
    autosave.state === 'saved' && autosave.savedAt
      ? t('save.saved', { time: local.timeWithSeconds(autosave.savedAt) })
      : t(`save.${autosave.state}`);

  if (!caseData) return null;

  return (
    <div className="space-y-6 lg:mx-[calc(50%-50vw+1rem)]">
      <div className="mx-auto max-w-[96rem] space-y-6">
        <Header label={t('label')} title={caseData.title} tone="candidate" />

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
              {deliverable.deadlineAt ? (
                <span className="font-mono text-xs text-text-3">
                  {t('deadline', { time: local.time(deliverable.deadlineAt) })}
                </span>
              ) : null}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4">
            <SaveIndicator
              state={timeUp ? 'locked' : autosave.state}
              label={timeUp ? t('save.locked') : saveLabel}
            />
            {timeUp ? null : (
              <Button loading={submitting} onClick={askSubmit}>
                {submitting ? t('submitting') : t('submit')}
              </Button>
            )}
          </div>
        </HudFrame>

        {initial.restored ? <Notice tone="info">{t('restored')}</Notice> : null}
        <div aria-live="polite">
          {submitError ? <Notice tone="fail">{te(submitError)}</Notice> : null}
        </div>

        {targets.length > 0 ? (
          <div
            id="deliverable-errors"
            tabIndex={-1}
            role="alert"
            className="space-y-2 border border-fail/60 bg-panel p-4 focus:outline-none"
          >
            <p className="font-medium text-fail">{t('errorsTitle', { n: targets.length })}</p>
            <ul className="space-y-1 text-sm">
              {targets.map((target) => (
                <li key={target.key}>
                  <a
                    href={target.href}
                    className="text-text-2 underline underline-offset-4 hover:text-foreground"
                  >
                    {target.label}
                  </a>
                  <span className="text-text-3"> — {issue(errors[target.key])}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <aside
            aria-label={t('caseLabel')}
            tabIndex={0}
            className="space-y-8 focus-visible:outline-2 lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto lg:pr-4"
          >
            <ProductCase content={caseData} idPrefix="ws-case" dense />
            <RubricWeights rubric={caseData.rubric} idPrefix="ws-case" />
          </aside>
          <div className="min-w-0">
            <DeliverableEditor
              state={editor}
              onChange={change}
              errors={errors}
              backlog={caseData.messyBacklog.map((item) => ({ id: item.id, text: item.text }))}
              readOnly={timeUp}
            />
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        title={t('confirm.title')}
        confirmLabel={t('confirm.confirm')}
        cancelLabel={t('confirm.cancel')}
        busy={submitting}
        onConfirm={() => void submit()}
        onCancel={() => {
          setConfirming(false);
        }}
      >
        {t('confirm.body', { n: editor.stories.length })}
      </ConfirmDialog>
    </div>
  );
}

const FIELD_KEYS = {
  stories: true,
  title: true,
  narrative: true,
  criteria: true,
  backlogRefs: true,
  estimate: true,
  mvp: true,
  prioritizationRationale: true,
  outOfScope: true,
  risks: true,
  questionsForStakeholder: true,
} as const;
type FieldKey = keyof typeof FIELD_KEYS;

function SubmittedView({ deliverable }: { deliverable: CandidateDeliverable }) {
  const t = useTranslations('deliverable.submitted');
  const local = useLocalTime();
  return (
    <div className="space-y-8">
      <Header label={`✓ ${t('label')}`} title={t('title')} tone="pass">
        <p className="text-lg text-text-2">{t('body')}</p>
        {deliverable.submittedAt ? (
          <p className="font-mono text-sm text-text-3">
            {t('at', { date: local.dateTime(deliverable.submittedAt) })}
          </p>
        ) : null}
        <BackHome />
      </Header>
      {deliverable.draft ? <DeliverableSummary draft={deliverable.draft} /> : null}
    </div>
  );
}
