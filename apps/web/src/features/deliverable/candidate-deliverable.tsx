'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CandidateDeliverable, ProductDeliverableDraft } from '@hiremind/shared';
import { Button, Notice, Skeleton } from '@hiremind/ui';
import { candidateApi } from '@/lib/api/candidate';
import {
  deliverableApi,
  deliverableErrorKind,
  type DeliverableErrorKind,
} from '@/lib/api/deliverable';
import type { BackupStore } from '@/lib/deliverable/backup';
import {
  clearBackup,
  fromDraft,
  readBackup,
  safeStorage,
  toDraft,
  validateDeliverable,
  writeBackup,
  type DeliverableErrors,
  type EditorState,
} from '@/lib/deliverable/deliverable';
import { ProductCase, RubricWeights } from '@/features/challenge/product-case';
import { useLocalTime } from '@/features/challenge/use-clock';
import { DeliverableEditor, useIssueText } from './deliverable-editor';
import { DeliverableSummary } from './deliverable-summary';
import { HrWorkspace } from './hr-workspace';
import { HrSummary } from './hr-summary';
import {
  BackHome,
  focusErrors,
  ReadyStage,
  StageHeader,
  WorkspaceShell,
  type ErrorTarget,
} from './stage';
import { useTimedEditor } from './use-timed-editor';

type Load =
  | { status: 'loading' }
  | { status: 'invalid' }
  | { status: 'error'; kind: DeliverableErrorKind }
  /** 404 (sin ronda de reto todavía) se muestra igual que LOCKED. */
  | { status: 'ready'; deliverable: CandidateDeliverable | null; scope: string };

const TITLE_ID = 'deliverable-title';

/**
 * Entregable del candidato (retos DELIVERABLE: PRODUCT y, desde F4.5b, HR): reglas -> editor con el
 * caso a la izquierda, autoguardado y reloj -> entrega. El plazo lo controla el servidor: un 409 al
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
      document.getElementById(TITLE_ID)?.focus();
    }
    lastStatus.current = viewKey;
  }, [viewKey]);

  const refresh = useCallback(() => {
    setNonce((n) => n + 1);
  }, []);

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
      <StageHeader
        titleId={TITLE_ID}
        label={t('invalid.label')}
        title={t('invalid.title')}
        tone="fail"
      >
        <p className="text-text-2">{t('invalid.body')}</p>
      </StageHeader>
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
  const lost = () => {
    setLoad({ status: 'invalid' });
  };

  if (!deliverable || deliverable.status === 'LOCKED') {
    return (
      <StageHeader titleId={TITLE_ID} label={t('locked.label')} title={t('locked.title')}>
        <p className="text-lg text-text-2">{t('locked.body')}</p>
        <BackHome />
      </StageHeader>
    );
  }
  if (deliverable.status === 'READY') {
    return <ReadyView deliverable={deliverable} onUpdate={update} onSessionLost={lost} />;
  }
  if (deliverable.status === 'IN_PROGRESS') {
    const key = deliverable.startedAt ?? 'ws';
    const props = {
      deliverable,
      scope,
      onUpdate: update,
      onRefresh: refresh,
      onSessionLost: lost,
    };
    if (deliverable.template === 'HR') {
      if (!deliverable.hrCase) return <Notice tone="fail">{t('errors.generic')}</Notice>;
      return <HrWorkspace key={key} {...props} />;
    }
    if (!deliverable.case) return <Notice tone="fail">{t('errors.generic')}</Notice>;
    return <ProductWorkspace key={key} {...props} />;
  }
  return <SubmittedView deliverable={deliverable} />;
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
  const th = useTranslations('deliverable.hr.ready');
  const te = useTranslations('deliverable.errors');
  const minutes = deliverable.durationMinutes;
  const hr = deliverable.template === 'HR';
  const rules = hr
    ? [
        t('rules.timer', { minutes }),
        th('rules.case'),
        t('rules.autosave'),
        t('rules.deadline'),
        th('rules.defense'),
      ]
    : [
        t('rules.timer', { minutes }),
        t('rules.case'),
        t('rules.autosave'),
        t('rules.deadline'),
        t('rules.defense'),
      ];

  return (
    <ReadyStage
      titleId={TITLE_ID}
      label={hr ? th('label') : t('label')}
      title={t('title')}
      lede={hr ? th('lede', { minutes }) : t('lede', { minutes })}
      rulesTitle={t('rulesTitle')}
      rules={rules}
      startLabel={t('start')}
      startingLabel={t('starting')}
      confirm={{
        title: t('confirm.title'),
        body: t('confirm.body', { minutes }),
        confirm: t('confirm.confirm'),
        cancel: t('confirm.cancel'),
      }}
      onStart={async () => {
        try {
          onUpdate(await deliverableApi.start());
          return null;
        } catch (e) {
          const kind = deliverableErrorKind(e);
          if (kind === 'session') {
            onSessionLost();
            return null;
          }
          return te(kind);
        }
      }}
    />
  );
}

export interface WorkspaceProps {
  readonly deliverable: CandidateDeliverable;
  readonly scope: string;
  readonly onUpdate: (next: CandidateDeliverable) => void;
  readonly onRefresh: () => void;
  readonly onSessionLost: () => void;
}

/** Copia local del entregable PRODUCT (las funciones de F4.5, misma clave). */
const productBackup: BackupStore<ProductDeliverableDraft> = {
  read: (scope) => readBackup(safeStorage(), scope),
  write: (scope, backup) => {
    writeBackup(safeStorage(), scope, backup);
  },
  clear: (scope) => {
    clearBackup(safeStorage(), scope);
  },
};

/** Etiqueta legible e id del campo para cada error (resumen de errores con enlaces). */
function productErrorTargets(
  errors: DeliverableErrors,
  state: EditorState,
  labels: { story: (n: number) => string; field: (key: string) => string },
  issue: ReturnType<typeof useIssueText>,
): ErrorTarget[] {
  return Object.keys(errors).map((key) => {
    const message = issue(errors[key]);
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
        message,
      };
    }
    if (key === 'stories') {
      return { key, href: '#stories-title', label: labels.field('stories'), message };
    }
    return { key, href: `#field-${key}`, label: labels.field(key), message };
  });
}

function ProductWorkspace({
  deliverable,
  scope,
  onUpdate,
  onRefresh,
  onSessionLost,
}: WorkspaceProps) {
  const t = useTranslations('deliverable.progress');
  const te = useTranslations('deliverable.errors');
  const tf = useTranslations('deliverable.fields');
  const issue = useIssueText();
  const caseData = deliverable.case;

  const ws = useTimedEditor<EditorState, ProductDeliverableDraft>({
    scope,
    serverDraft: deliverable.draft,
    serverSavedAt: deliverable.savedAt,
    deadlineAt: deliverable.deadlineAt,
    fromDraft,
    toDraft,
    backup: productBackup,
    save: (draft) => deliverableApi.saveDraft(draft),
    onRefresh,
    onSessionLost,
  });
  const [attempted, setAttempted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<DeliverableErrorKind | null>(null);

  const validation = validateDeliverable(ws.editor);
  const errors: DeliverableErrors = attempted && !validation.ok ? validation.errors : {};
  const targets = productErrorTargets(
    errors,
    ws.editor,
    {
      story: (n) => tf('story', { n }),
      field: (key) => tf(key in FIELD_KEYS ? (key as FieldKey) : 'other'),
    },
    issue,
  );

  const askSubmit = () => {
    setAttempted(true);
    setSubmitError(null);
    if (!validation.ok) {
      focusErrors();
      return;
    }
    setConfirming(true);
  };

  const submit = async () => {
    if (!validation.ok) return;
    setSubmitting(true);
    try {
      const next = await deliverableApi.submit(validation.data);
      ws.clearBackup();
      onUpdate(next);
    } catch (e) {
      const kind = deliverableErrorKind(e);
      if (kind === 'conflict') ws.lock();
      else if (kind === 'session') onSessionLost();
      else setSubmitError(kind);
    } finally {
      setSubmitting(false);
      setConfirming(false);
    }
  };

  if (!caseData) return null;

  return (
    <WorkspaceShell
      titleId={TITLE_ID}
      label={t('label')}
      title={caseData.title}
      deadlineAt={deliverable.deadlineAt}
      seconds={ws.seconds}
      timeUp={ws.timeUp}
      saveState={ws.autosave.state}
      savedAt={ws.autosave.savedAt}
      submitting={submitting}
      onSubmit={askSubmit}
      restored={ws.restored}
      submitError={submitError ? te(submitError) : null}
      errorTargets={targets}
      asideLabel={t('caseLabel')}
      aside={
        <>
          <ProductCase content={caseData} idPrefix="ws-case" dense />
          <RubricWeights rubric={caseData.rubric} idPrefix="ws-case" />
        </>
      }
      confirm={{
        open: confirming,
        title: t('confirm.title'),
        body: t('confirm.body', { n: ws.editor.stories.length }),
        confirmLabel: t('confirm.confirm'),
        cancelLabel: t('confirm.cancel'),
        onConfirm: () => void submit(),
        onCancel: () => {
          setConfirming(false);
        },
      }}
    >
      <DeliverableEditor
        state={ws.editor}
        onChange={ws.change}
        errors={errors}
        backlog={caseData.messyBacklog.map((item) => ({ id: item.id, text: item.text }))}
        readOnly={ws.timeUp}
      />
    </WorkspaceShell>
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
  const th = useTranslations('deliverable.hr');
  const local = useLocalTime();
  const hr = deliverable.template === 'HR';
  return (
    <div className="space-y-8">
      <StageHeader titleId={TITLE_ID} label={`✓ ${t('label')}`} title={t('title')} tone="pass">
        <p className="text-lg text-text-2">{hr ? th('submittedBody') : t('body')}</p>
        {deliverable.submittedAt ? (
          <p className="font-mono text-sm text-text-3">
            {t('at', { date: local.dateTime(deliverable.submittedAt) })}
          </p>
        ) : null}
        <BackHome />
      </StageHeader>
      {hr ? (
        deliverable.hrDraft ? (
          <HrSummary draft={deliverable.hrDraft} profiles={deliverable.hrCase?.candidateProfiles} />
        ) : null
      ) : deliverable.draft ? (
        <DeliverableSummary draft={deliverable.draft} />
      ) : null}
    </div>
  );
}
