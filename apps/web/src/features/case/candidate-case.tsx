'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  AccountingCaseAnswers,
  AccountingCaseAnswersDraft,
  AuditCaseAnswers,
  AuditCaseAnswersDraft,
  CandidateCase,
  CaseEvidenceView,
  CasePrefill,
} from '@hiremind/shared';
import { Button, Notice, Skeleton } from '@hiremind/ui';
import { candidateApi } from '@/lib/api/candidate';
import { caseApi, caseErrorKind, type CaseErrorKind } from '@/lib/api/case';
import type { BackupStore } from '@/lib/deliverable/backup';
import type { DeliverableErrors } from '@/lib/deliverable/deliverable';
import {
  accountingBackup,
  accountingFromDraft,
  accountingToDraft,
  accountingWithPrefill,
  auditBackup,
  auditFromDraft,
  auditToDraft,
  auditWithPrefill,
  prefillCounts,
  validateAccounting,
  validateAudit,
  type AccountingEditor,
  type AuditEditor,
} from '@/lib/case/case';
import { AccountingScenario } from '@/features/challenge/accounting-case';
import { AuditScenario } from '@/features/challenge/audit-case';
import { WorkbookButton } from '@/features/challenge/finance-ui';
import { RubricWeights } from '@/features/challenge/product-case';
import { useLocalTime } from '@/features/challenge/use-clock';
import { useIssueText } from '@/features/deliverable/deliverable-editor';
import {
  BackHome,
  focusErrors,
  ReadyStage,
  StageHeader,
  WorkspaceShell,
  type ErrorTarget,
} from '@/features/deliverable/stage';
import { useTimedEditor } from '@/features/deliverable/use-timed-editor';
import { AccountingAnswers, AuditAnswers, caseFieldId } from './case-editors';
import { AccountingSummary, AuditSummary } from './case-summary';
import { EvidenceUpload, formatBytes } from './evidence-upload';

type Load =
  | { status: 'loading' }
  | { status: 'invalid' }
  | { status: 'error'; kind: CaseErrorKind }
  /** 404 (sin ronda de reto todavía) se muestra igual que LOCKED. */
  | { status: 'ready'; data: CandidateCase | null; scope: string };

const TITLE_ID = 'case-title';

/**
 * Reto CASE del candidato (contabilidad y auditoría): reglas -> espacio de trabajo con el caso, la
 * descarga del Excel y las respuestas estructuradas con autoguardado, copia local y reloj ->
 * entrega. El plazo lo controla el servidor: un 409 al guardar pasa a solo lectura.
 */
export function CandidateCaseView() {
  const t = useTranslations('caseRound');
  const td = useTranslations('deliverable');
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const interviewId = candidateApi
      .current(controller.signal)
      .then((home) => home.interviewId)
      .catch(() => null);
    Promise.all([caseApi.current(controller.signal), interviewId])
      .then(([data, id]) => {
        setLoad({ status: 'ready', data, scope: id ?? data.startedAt ?? 'current' });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const kind = caseErrorKind(error);
        if (kind === 'session') {
          setLoad({ status: 'invalid' });
          return;
        }
        if (kind === 'not_found') {
          setLoad({ status: 'ready', data: null, scope: 'current' });
          return;
        }
        setLoad((prev) => (prev.status === 'ready' ? { ...prev } : { status: 'error', kind }));
      });
    return () => {
      controller.abort();
    };
  }, [nonce]);

  const lastStatus = useRef<string | null>(null);
  const viewKey = load.status === 'ready' ? (load.data?.status ?? 'LOCKED') : null;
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
        label={td('invalid.label')}
        title={td('invalid.title')}
        tone="fail"
      >
        <p className="text-text-2">{td('invalid.body')}</p>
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
          {td('retry')}
        </Button>
      </div>
    );
  }

  const { data, scope } = load;
  const update = (next: CandidateCase) => {
    setLoad({ status: 'ready', data: next, scope });
  };
  const lost = () => {
    setLoad({ status: 'invalid' });
  };

  if (!data || data.status === 'LOCKED') {
    return (
      <StageHeader titleId={TITLE_ID} label={t('locked.label')} title={t('locked.title')}>
        <p className="text-lg text-text-2">{t('locked.body')}</p>
        <BackHome />
      </StageHeader>
    );
  }
  if (data.status === 'READY') {
    return <ReadyView data={data} onUpdate={update} onSessionLost={lost} />;
  }
  if (data.status === 'IN_PROGRESS') {
    const key = data.startedAt ?? 'ws';
    const common = { data, scope, onUpdate: update, onRefresh: refresh, onSessionLost: lost };
    if (data.template === 'ACCOUNTING' && data.accounting) {
      return <AccountingWorkspace key={key} {...common} />;
    }
    if (data.template === 'AUDIT' && data.audit) {
      return <AuditWorkspace key={key} {...common} />;
    }
    return <Notice tone="fail">{t('errors.generic')}</Notice>;
  }
  return <SubmittedView data={data} />;
}

function ReadyView({
  data,
  onUpdate,
  onSessionLost,
}: {
  data: CandidateCase;
  onUpdate: (next: CandidateCase) => void;
  onSessionLost: () => void;
}) {
  const t = useTranslations('caseRound.ready');
  const tc = useTranslations('caseRound');
  const minutes = data.durationMinutes;
  const kind = data.template === 'AUDIT' ? 'audit' : 'accounting';
  return (
    <ReadyStage
      titleId={TITLE_ID}
      label={t(`label_${kind}`)}
      title={t('title')}
      lede={t(`lede_${kind}`, { minutes })}
      rulesTitle={t('rulesTitle')}
      rules={[
        t('rules.timer', { minutes }),
        t('rules.workbook'),
        t(`rules.answers_${kind}`),
        t('rules.evidence', { max: formatBytes(5 * 1024 * 1024) }),
        t('rules.autosave'),
        t('rules.deadline'),
        t('rules.defense'),
      ]}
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
          onUpdate(await caseApi.start());
          return null;
        } catch (e) {
          const k = caseErrorKind(e);
          if (k === 'session') {
            onSessionLost();
            return null;
          }
          return tc(`errors.${k}`);
        }
      }}
    />
  );
}

interface WorkspaceProps {
  readonly data: CandidateCase;
  readonly scope: string;
  readonly onUpdate: (next: CandidateCase) => void;
  readonly onRefresh: () => void;
  readonly onSessionLost: () => void;
}

/** Destino del enlace del resumen de errores para una clave (celdas de tabla, chips, radios). */
function caseErrorHref(key: string): string {
  const parts = key.split('.');
  const [head, index, field] = parts;
  const tables: Record<string, string> = {
    reconciliationItems: 'transactionRef',
    adjustingEntries: 'debit',
    exceptions: 'transactionRef',
  };
  if (head && tables[head] !== undefined && index !== undefined) {
    return `#f-${head}-r${index}-${field ?? tables[head]}`;
  }
  if (head === 'findings' && field === 'risk') return `#${caseFieldId(key)}-NONE`;
  if (head === 'findings' && index !== undefined && field === undefined) {
    return `#${caseFieldId(`findings.${index}.condition`)}`;
  }
  return `#${caseFieldId(key)}`;
}

const FIELD_LABELS = new Set([
  'sample',
  'method',
  'size',
  'justification',
  'transactionRefs',
  'reconciliationItems',
  'adjustingEntries',
  'exceptions',
  'findings',
  'note',
  'transactionRef',
  'kind',
  'amount',
  'account',
  'debit',
  'credit',
  'memo',
  'deviationType',
  'condition',
  'criteria',
  'cause',
  'effect',
  'recommendation',
  'risk',
]);

function useCaseFieldLabel() {
  const t = useTranslations('caseRound.fields');
  // Las claves vienen del contrato; una desconocida cae en "Campo".
  const label = (key: string | undefined) =>
    t((key && FIELD_LABELS.has(key) ? key : 'other') as 'other');
  return (key: string): string => {
    const [head, index, field] = key.split('.');
    if (head === 'sample') return `${label('sample')} · ${label(index ?? 'transactionRefs')}`;
    const n = Number(index) + 1;
    if (index === undefined || Number.isNaN(n)) return label(head);
    const row = t('row', { table: label(head), n });
    return field ? `${row} · ${label(field)}` : row;
  };
}

/**
 * Espacio de trabajo común a contabilidad y auditoría: misma barra, mismo autoguardado, misma
 * copia local; cambian el editor, el escenario y la validación.
 */
function CaseWorkspace<E, D, A>({
  data,
  scope,
  onUpdate,
  onRefresh,
  onSessionLost,
  title,
  serverDraft,
  fromDraft,
  toDraft,
  backup,
  validate,
  save,
  submitAnswers,
  withPrefill,
  scenario,
  renderEditor,
}: WorkspaceProps & {
  title: string;
  serverDraft: D | null;
  fromDraft: (draft: D | null) => E;
  toDraft: (state: E) => D;
  backup: BackupStore<D>;
  validate: (state: E) => { ok: true; data: A } | { ok: false; errors: DeliverableErrors };
  save: (draft: D) => Promise<{ savedAt: string }>;
  submitAnswers: (answers: A) => Promise<CandidateCase>;
  /** Formulario con lo leído del Excel aplicado, o null si el libro no trae este tipo de caso. */
  withPrefill: (state: E, prefill: CasePrefill) => E | null;
  scenario: ReactNode;
  renderEditor: (props: {
    state: E;
    onChange: (next: E) => void;
    errors: DeliverableErrors;
    readOnly: boolean;
  }) => ReactNode;
}) {
  const t = useTranslations('deliverable.progress');
  const tc = useTranslations('caseRound');
  const issue = useIssueText();
  const fieldLabel = useCaseFieldLabel();
  const [evidence, setEvidence] = useState<CaseEvidenceView | null>(data.evidence);
  // Hojas de respuestas leídas del Excel recién subido: se ofrecen, no se aplican solas.
  const [prefill, setPrefill] = useState<CasePrefill | null>(null);
  const [prefilled, setPrefilled] = useState(false);

  const ws = useTimedEditor<E, D>({
    scope,
    serverDraft,
    serverSavedAt: data.savedAt,
    deadlineAt: data.deadlineAt,
    fromDraft,
    toDraft,
    backup,
    save,
    onRefresh,
    onSessionLost,
  });
  const [attempted, setAttempted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<CaseErrorKind | null>(null);

  const validation = validate(ws.editor);
  const errors: DeliverableErrors = attempted && !validation.ok ? validation.errors : {};
  const targets: ErrorTarget[] = Object.keys(errors).map((key) => ({
    key,
    href: caseErrorHref(key),
    label: fieldLabel(key),
    message: issue(errors[key]),
  }));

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
      const next = await submitAnswers(validation.data);
      ws.clearBackup();
      onUpdate(next);
    } catch (e) {
      const kind = caseErrorKind(e);
      if (kind === 'conflict') ws.lock();
      else if (kind === 'session') onSessionLost();
      else setSubmitError(kind);
    } finally {
      setSubmitting(false);
      setConfirming(false);
    }
  };

  const fetchWorkbook = () => caseApi.workbook();
  const onWorkbookError = (error: unknown) => {
    const kind = caseErrorKind(error);
    if (kind === 'session') {
      onSessionLost();
      return true;
    }
    return false;
  };

  return (
    <WorkspaceShell
      titleId={TITLE_ID}
      label={t('label')}
      title={title}
      deadlineAt={data.deadlineAt}
      seconds={ws.seconds}
      timeUp={ws.timeUp}
      saveState={ws.autosave.state}
      savedAt={ws.autosave.savedAt}
      submitting={submitting}
      onSubmit={askSubmit}
      restored={ws.restored}
      submitError={submitError ? tc(`errors.${submitError}`) : null}
      errorTargets={targets}
      asideLabel={t('caseLabel')}
      aside={
        <>
          <div className="space-y-3 border border-amber/50 bg-panel p-4">
            <p className="label-mono text-amber-text">{tc('workbook.title')}</p>
            <p className="text-sm text-text-2">{tc('workbook.body')}</p>
            {data.workbookAvailable ? (
              <WorkbookButton
                fetchUrl={fetchWorkbook}
                label={tc('workbook.download')}
                busyLabel={tc('workbook.downloading')}
                errorLabel={tc('workbook.failed')}
                variant="primary"
                size="lg"
                onError={onWorkbookError}
              />
            ) : (
              <Notice tone="info">{tc('workbook.pending')}</Notice>
            )}
            <ol className="space-y-1.5 border-t border-border pt-3 text-sm text-text-2">
              {(['one', 'two', 'three'] as const).map((step, i) => (
                <li key={step} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-1">
                  <span className="font-mono text-xs leading-6 text-amber-text">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="leading-6">{tc(`workbook.steps.${step}`)}</span>
                </li>
              ))}
            </ol>
          </div>
          {scenario}
        </>
      }
      confirm={{
        open: confirming,
        title: t('confirm.title'),
        body: evidence ? tc('confirmBody') : tc('confirmBodyNoEvidence'),
        confirmLabel: t('confirm.confirm'),
        cancelLabel: t('confirm.cancel'),
        onConfirm: () => void submit(),
        onCancel: () => {
          setConfirming(false);
        },
      }}
    >
      <div className="space-y-10">
        {renderEditor({
          state: ws.editor,
          onChange: ws.change,
          errors,
          readOnly: ws.timeUp,
        })}
        <EvidenceUpload
          evidence={evidence}
          onUploaded={(view) => {
            setEvidence({ uploadedAt: view.uploadedAt, sizeBytes: view.sizeBytes });
            const usable =
              view.prefill !== undefined && withPrefill(ws.editor, view.prefill) !== null;
            setPrefill(usable && view.prefill !== undefined ? view.prefill : null);
            setPrefilled(false);
          }}
          onConflict={ws.lock}
          onSessionLost={onSessionLost}
          disabled={ws.timeUp}
        />
        <div aria-live="polite">
          {prefill !== null && !ws.timeUp ? (
            <Notice tone="info" label={tc('prefill.label')}>
              <p>{tc(`prefill.found.${data.template}`, prefillCounts(prefill))}</p>
              <p className="mt-1 text-text-3">{tc('prefill.replaces')}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-3"
                onClick={() => {
                  const next = withPrefill(ws.editor, prefill);
                  if (next !== null) ws.change(next);
                  setPrefill(null);
                  setPrefilled(true);
                }}
              >
                {tc('prefill.apply')}
              </Button>
            </Notice>
          ) : null}
          {prefilled ? (
            <Notice tone="pass" label={tc('prefill.doneLabel')}>
              {tc('prefill.done')}
            </Notice>
          ) : null}
        </div>
      </div>
    </WorkspaceShell>
  );
}

function AccountingWorkspace(props: WorkspaceProps) {
  const scenario = props.data.accounting;
  if (!scenario) return null;
  return (
    <CaseWorkspace<AccountingEditor, AccountingCaseAnswersDraft, AccountingCaseAnswers>
      {...props}
      title={scenario.title}
      serverDraft={props.data.accountingDraft}
      fromDraft={accountingFromDraft}
      toDraft={accountingToDraft}
      backup={accountingBackup}
      validate={validateAccounting}
      save={(draft) => caseApi.saveDraft(draft)}
      submitAnswers={(answers) => caseApi.submit(answers)}
      withPrefill={accountingWithPrefill}
      scenario={
        <>
          <AccountingScenario content={scenario} idPrefix="ws-acc" dense />
          <RubricWeights rubric={scenario.rubric} idPrefix="ws-acc" />
        </>
      }
      renderEditor={(editor) => <AccountingAnswers {...editor} scenario={scenario} />}
    />
  );
}

function AuditWorkspace(props: WorkspaceProps) {
  const scenario = props.data.audit;
  if (!scenario) return null;
  return (
    <CaseWorkspace<AuditEditor, AuditCaseAnswersDraft, AuditCaseAnswers>
      {...props}
      title={scenario.title}
      serverDraft={props.data.auditDraft}
      fromDraft={auditFromDraft}
      toDraft={auditToDraft}
      backup={auditBackup}
      validate={validateAudit}
      save={(draft) => caseApi.saveDraft(draft)}
      submitAnswers={(answers) => caseApi.submit(answers)}
      withPrefill={auditWithPrefill}
      scenario={
        <>
          <AuditScenario content={scenario} idPrefix="ws-aud" dense />
          <RubricWeights rubric={scenario.rubric} idPrefix="ws-aud" />
        </>
      }
      renderEditor={(editor) => <AuditAnswers {...editor} />}
    />
  );
}

function SubmittedView({ data }: { data: CandidateCase }) {
  const t = useTranslations('caseRound.submitted');
  const local = useLocalTime();
  return (
    <div className="space-y-8">
      <StageHeader titleId={TITLE_ID} label={`✓ ${t('label')}`} title={t('title')} tone="pass">
        <p className="text-lg text-text-2">{t('body')}</p>
        {data.submittedAt ? (
          <p className="font-mono text-sm text-text-3">
            {t('at', { date: local.dateTime(data.submittedAt) })}
          </p>
        ) : null}
        <p className="font-mono text-sm text-text-3">
          {data.evidence
            ? t('evidence', {
                time: local.dateTime(data.evidence.uploadedAt),
                size: formatBytes(data.evidence.sizeBytes),
              })
            : t('noEvidence')}
        </p>
        <BackHome />
      </StageHeader>
      {data.template === 'ACCOUNTING' && data.accountingDraft ? (
        <AccountingSummary draft={data.accountingDraft} currency={data.accounting?.currency} />
      ) : null}
      {data.template === 'AUDIT' && data.auditDraft ? (
        <AuditSummary draft={data.auditDraft} />
      ) : null}
    </div>
  );
}
