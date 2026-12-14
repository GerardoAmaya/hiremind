'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import {
  CHALLENGE_MAX_GENERATION_ATTEMPTS,
  DEFAULT_ORG_CHALLENGE_GENERATIONS_PER_DAY,
  type ChallengeTemplateKey,
} from '@hiremind/shared';
import {
  Button,
  CheckRow,
  ConfirmDialog,
  HudFrame,
  MonoLabel,
  Notice,
  Skeleton,
  StatusChip,
  TerminalBlock,
  type CheckStatus,
  type StatusChipTone,
  type TerminalEntry,
  type TerminalEntryKind,
  SegmentedMeter,
} from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { EXPIRED_LOGIN } from '@/features/shell/use-resource';
import {
  challengeApi,
  challengeErrorKind,
  type ChallengeDetail,
  type ChallengeErrorKind,
} from '@/lib/api/challenge';
import { isApiError } from '@/lib/api/errors';
import {
  displayTestName,
  estimatedProgress,
  formatElapsed,
  generationSteps,
<<<<<<< HEAD
  readableRunnerLog,
=======
  hasValidationPhase,
>>>>>>> origin/main
  visibleValidationStep,
  groupHiddenTests,
  isGenerating,
  productGenerationSteps,
  qaGenerationSteps,
  sortBugs,
  RECRUITER_POLL_MS,
  tailLines,
  validationRun,
  type StepStatus,
  type ValidationRun,
} from '@/lib/challenge/challenge';
import { AccountingReview } from './accounting-case';
import { AuditReview } from './audit-case';
import { ChallengeBrief } from './challenge-brief';
import { WorkbookButton } from './finance-ui';
import { HrCaseReview } from './hr-case';
import { ProductCase, ProductRubric } from './product-case';
import { DetectionMark, QaBugs } from './qa-bugs';
import {
  BUILTIN_CHOICE,
  orgRepoAllowed,
  showsSourceChoice,
  SourcePicker,
  SourceSummary,
  useOrgTemplates,
  type SourceChoice,
} from './challenge-source';
import { ReadmeExample, VacancyRepo } from './vacancy-repo';

/** Errores de acción: los del reto más los de F4.6 al generar sobre el repo propio. */
type PanelError = ChallengeErrorKind | 'orgRepoConflict' | 'orgRepoUnsupported';

type PanelState =
  | { status: 'loading' }
  | { status: 'none' }
  | { status: 'error'; kind: ChallengeErrorKind }
  | { status: 'ready'; detail: ChallengeDetail };

const STATUS_TONE: Record<ChallengeDetail['status'], StatusChipTone> = {
  GENERATING: 'amber',
  VALIDATING: 'amber',
  READY_FOR_REVIEW: 'candidate',
  PUBLISHED: 'pass',
  FAILED: 'fail',
};

/**
 * Reto técnico de la vacante (F4): generar, seguir la generación en vivo, revisar y publicar.
 * Mientras se genera o valida consulta cada 3 s; un fallo de red durante el sondeo no borra la
 * vista, solo se reintenta en el siguiente ciclo.
 */
export function JobChallengePanel({
  orgId,
  jobId,
  template,
}: {
  orgId: string;
  jobId: string;
  template: ChallengeTemplateKey;
}) {
  const t = useTranslations('jobChallenge');
  const tc = useTranslations('common');
  const router = useRouter();
  const [state, setState] = useState<PanelState>({ status: 'loading' });
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState<'generate' | 'publish' | null>(null);
  const [confirm, setConfirm] = useState<'publish' | 'regenerate' | null>(null);
  const [actionError, setActionError] = useState<PanelError | null>(null);
  // F4.6: origen del reto (plantilla de HireMind o repo propio validado de la empresa).
  const [orgRepoNonce, setOrgRepoNonce] = useState(0);
  const templates = useOrgTemplates(template, orgRepoNonce);
  const [sourceChoice, setSourceChoice] = useState<SourceChoice | null>(null);

  const [sessionLost, setSessionLost] = useState(false);

  // 401 tras el intento de refresh del cliente: sesión perdida, vuelve al login con la ruta.
  useEffect(() => {
    if (sessionLost) router.replace(EXPIRED_LOGIN(window.location.pathname));
  }, [sessionLost, router]);

  useEffect(() => {
    const controller = new AbortController();
    challengeApi
      .detail(orgId, jobId, controller.signal)
      .then((detail) => {
        setState({ status: 'ready', detail });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const kind = challengeErrorKind(error);
        if (kind === 'session') {
          setSessionLost(true);
          return;
        }
        if (kind === 'not_found') {
          setState({ status: 'none' });
          return;
        }
        // Si ya había datos (sondeo), se conservan; el objeto nuevo reprograma el siguiente ciclo.
        setState((prev) => (prev.status === 'ready' ? { ...prev } : { status: 'error', kind }));
      });
    return () => {
      controller.abort();
    };
  }, [orgId, jobId, nonce]);

  // Sondeo mientras la generación sigue en curso.
  useEffect(() => {
    if (state.status !== 'ready' || !isGenerating(state.detail.status)) return;
    const id = setTimeout(() => {
      setNonce((n) => n + 1);
    }, RECRUITER_POLL_MS);
    return () => {
      clearTimeout(id);
    };
  }, [state]);

  const detail = state.status === 'ready' ? state.detail : null;

  // La elección solo aparece con un repo propio validado; si no, siempre plantilla de HireMind.
  // Por defecto se repite el origen del reto actual (al regenerar).
  const pickerVisible = showsSourceChoice(template, templates);
  // Por defecto se repite la base del reto actual si sigue entre las plantillas importadas.
  const previous: SourceChoice =
    detail?.source?.kind === 'org_repo'
      ? (() => {
          const repo = detail.source.repoFullName;
          const same = templates.find((x) => x.repoFullName === repo);
          return same ? { kind: 'org_repo', templateId: same.templateId } : BUILTIN_CHOICE;
        })()
      : BUILTIN_CHOICE;
  const source: SourceChoice =
    pickerVisible && orgRepoAllowed(template) ? (sourceChoice ?? previous) : BUILTIN_CHOICE;

  const run = async (action: 'generate' | 'publish') => {
    setBusy(action);
    setActionError(null);
    try {
      const next =
        action === 'generate'
          ? await challengeApi.generate(
              orgId,
              jobId,
              // Sin elección visible no se manda cuerpo: la API usa la plantilla de la vacante.
              pickerVisible ? { source } : undefined,
            )
          : await challengeApi.publish(orgId, jobId);
      setState({ status: 'ready', detail: next });
    } catch (error) {
      const kind = challengeErrorKind(error);
      if (kind === 'session') {
        setSessionLost(true);
        return;
      }
      const ownRepo = action === 'generate' && source.kind === 'org_repo';
      if (ownRepo && isApiError(error) && error.status === 422) {
        setActionError('orgRepoUnsupported');
      } else if (ownRepo && kind === 'conflict') {
        // 409 con repo propio: la conexión o la validación cambiaron. Se refrescan ambos.
        setActionError('orgRepoConflict');
        setOrgRepoNonce((n) => n + 1);
        setNonce((n) => n + 1);
      } else {
        setActionError(kind);
        // 409: el estado cambió en el servidor; se vuelve a pedir para mostrar el real.
        if (kind === 'conflict') setNonce((n) => n + 1);
      }
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const sourcePicker = (name: string) =>
    pickerVisible ? (
      <SourcePicker
        name={name}
        template={template}
        templates={templates}
        value={source}
        onChange={setSourceChoice}
      />
    ) : null;

  return (
    <section aria-labelledby="job-challenge" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <h2 id="job-challenge" className="label-mono text-text-3">
          {t('title')}
        </h2>
        {detail ? (
          <StatusChip
            tone={STATUS_TONE[detail.status]}
            label={t(`status.${detail.status}`)}
            live={isGenerating(detail.status)}
          />
        ) : null}
      </div>

      <div aria-live="polite">
        {actionError ? <Notice tone="fail">{t(`errors.${actionError}`)}</Notice> : null}
      </div>

      {state.status === 'loading' ? (
        <div aria-busy="true" className="space-y-3">
          <p role="status" className="label-mono text-text-3">
            {t('loading')}
          </p>
          <Skeleton className="h-40" />
        </div>
      ) : state.status === 'error' ? (
        <div className="space-y-3">
          <Notice tone="fail">{t(`errors.${state.kind}`)}</Notice>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setState({ status: 'loading' });
              setNonce((n) => n + 1);
            }}
          >
            {tc('retry')}
          </Button>
        </div>
      ) : state.status === 'none' ? (
        <NoneView
          template={template}
          busy={busy === 'generate'}
          onGenerate={() => void run('generate')}
          sourcePicker={sourcePicker('source-new')}
        />
      ) : isGenerating(state.detail.status) ? (
        <LiveView detail={state.detail} />
      ) : state.detail.status === 'FAILED' ? (
        <FailedView
          detail={state.detail}
          busy={busy === 'generate'}
          onRegenerate={() => void run('generate')}
          sourcePicker={sourcePicker('source-failed')}
        />
      ) : (
        <ReviewView
          detail={state.detail}
          orgId={orgId}
          jobId={jobId}
          busy={busy}
          onPublish={() => {
            setConfirm('publish');
          }}
          onRegenerate={() => {
            setConfirm('regenerate');
          }}
        />
      )}

      <ConfirmDialog
        open={confirm === 'publish'}
        title={t('confirmPublish.title')}
        confirmLabel={t('confirmPublish.confirm')}
        cancelLabel={t('confirmPublish.cancel')}
        busy={busy === 'publish'}
        onConfirm={() => void run('publish')}
        onCancel={() => {
          setConfirm(null);
        }}
      >
        {t('confirmPublish.body')}
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'regenerate'}
        title={t('confirmRegenerate.title')}
        confirmLabel={t('confirmRegenerate.confirm')}
        cancelLabel={t('confirmRegenerate.cancel')}
        tone="danger"
        busy={busy === 'generate'}
        onConfirm={() => void run('generate')}
        onCancel={() => {
          setConfirm(null);
        }}
      >
        <div className="space-y-4">
          <p>{t('confirmRegenerate.body')}</p>
          {sourcePicker('source-regenerate')}
        </div>
      </ConfirmDialog>
    </section>
  );
}

type NoneItem =
  | 'context'
  | 'stories'
  | 'contract'
  | 'tests'
  | 'qaApp'
  | 'qaBugs'
  | 'productCase'
  | 'productStakeholder'
  | 'productRubric'
  | 'accountingCase'
  | 'accountingErrors'
  | 'auditCase'
  | 'auditDeviations'
  | 'workbook'
  | 'caseKey'
  | 'hrCase'
  | 'hrTraps'
  | 'hrRubric';

const NONE_ITEMS: Partial<Record<ChallengeTemplateKey, readonly NoneItem[]>> & {
  API: readonly NoneItem[];
} = {
  API: ['context', 'stories', 'contract', 'tests'],
  QA: ['context', 'stories', 'qaApp', 'qaBugs', 'tests'],
  PRODUCT: ['productCase', 'productStakeholder', 'productRubric'],
  ACCOUNTING: ['accountingCase', 'accountingErrors', 'workbook', 'caseKey'],
  AUDIT: ['auditCase', 'auditDeviations', 'workbook', 'caseKey'],
  HR: ['hrCase', 'hrTraps', 'hrRubric'],
};

const CODE_TEMPLATE_KEYS: readonly ChallengeTemplateKey[] = ['API', 'FULLSTACK', 'QA'];

function NoneView({
  template,
  busy,
  onGenerate,
  sourcePicker,
}: {
  template: ChallengeTemplateKey;
  busy: boolean;
  onGenerate: () => void;
  sourcePicker: ReactNode;
}) {
  const t = useTranslations('jobChallenge.none');
  const tc = useTranslations('jobChallenge');
  const items = NONE_ITEMS[template] ?? NONE_ITEMS.API;
  return (
    <HudFrame className="space-y-5 p-6">
      <div className="space-y-2">
        <p className="font-condensed text-2xl font-semibold">{t('title')}</p>
        <p className="text-text-2">
          {template === 'QA'
            ? t('bodyQa')
            : template === 'PRODUCT'
              ? t('bodyProduct')
              : template === 'ACCOUNTING'
                ? t('bodyAccounting')
                : template === 'AUDIT'
                  ? t('bodyAudit')
                  : template === 'HR'
                    ? t('bodyHr')
                    : t('body', { template })}
        </p>
      </div>
      <ol className="space-y-2">
        {items.map((item, index) => (
          <li key={item} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2 text-sm">
            <span className="font-mono text-xs leading-6 text-amber-text">
              {String(index + 1).padStart(2, '0')}
            </span>
            <span className="leading-6 text-text-2">{t(`items.${item}`)}</span>
          </li>
        ))}
      </ol>
      {sourcePicker}
      {CODE_TEMPLATE_KEYS.includes(template) ? <ReadmeExample /> : null}
      <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-text-3">
          {t('note', { n: DEFAULT_ORG_CHALLENGE_GENERATIONS_PER_DAY })}
        </p>
        <Button onClick={onGenerate} loading={busy} className="shrink-0">
          {busy ? tc('generating') : tc('generate')}
        </Button>
      </div>
    </HudFrame>
  );
}

const STEP_KIND: Record<StepStatus, TerminalEntryKind> = {
  pending: 'info',
  running: 'wait',
  ok: 'ok',
  fail: 'fail',
};

/** Arma las líneas de la terminal a partir del estado del reto y de sus corridas. */
function useGenerationLog(detail: ChallengeDetail): TerminalEntry[] {
  const t = useTranslations('jobChallenge.live');
  const attempt = Math.max(1, detail.attempt);
  if (detail.template === 'QA') return qaLog(detail, attempt, t);
  if (detail.template === 'PRODUCT' || detail.template === 'HR') {
    return productLog(detail, attempt, t);
  }
  if (detail.template === 'ACCOUNTING' || detail.template === 'AUDIT') {
    return caseLog(detail, attempt, t);
  }
  const steps = generationSteps(detail);
  const runs: [ValidationRun | null, ValidationRun | null] = [
    validationRun(detail, 'VALIDATE_REFERENCE'),
    validationRun(detail, 'VALIDATE_TEMPLATE'),
  ];
  const entries: TerminalEntry[] = [
    {
      id: `${attempt}-cmd`,
      kind: 'command',
      text: t('command', { template: detail.template, n: attempt }),
    },
    {
      id: `${attempt}-gen-${steps[0]}`,
      kind: STEP_KIND[steps[0]],
      text: t('steps.generate'),
      meta: t(`stepStatus.${steps[0]}`),
    },
  ];
  // Una sola línea de validación: la corrida contra la plantilla vacía se hace igual, pero no se
  // muestra como paso aparte (su estado va dentro de esta línea).
  const step = visibleValidationStep(detail);
  const [reference, template] = runs;
  entries.push({
    id: `${attempt}-reference-${step}`,
    kind: STEP_KIND[step],
    text: t('steps.reference'),
    // Los conteos son los de la referencia. Si lo que falló fue la corrida oculta, se muestra el
    // estado (un "3 pasaron · 0 fallaron" junto a un fallo confundiría).
    meta:
      reference?.outcome === 'completed' && (step !== 'fail' || reference.ok === false)
        ? t('counts', { passed: reference.passed, failed: reference.failed })
        : t(`stepStatus.${step}`),
  });
  for (const [key, run] of [
    ['reference', reference],
    ['template', template],
  ] as const) {
    if (run?.outcome === 'error') {
      entries.push({ id: `${attempt}-${key}-error`, kind: 'fail', text: t('runError') });
    }
    // El registro de la plantilla solo se enseña si esa corrida falló (para poder diagnosticar).
    const tail = run && (key === 'reference' || step === 'fail') ? tailLines(run.logTail) : '';
    if (tail) entries.push({ id: `${attempt}-${key}-log`, kind: 'output', text: tail });
  }
  return entries;
}

type LiveT = ReturnType<typeof useTranslations<'jobChallenge.live'>>;

/** QA: HUs, app de referencia y fallas -> una sola corrida VALIDATE_QA (referencia + variantes). */
function qaLog(detail: ChallengeDetail, attempt: number, t: LiveT): TerminalEntry[] {
  const [gen, qa] = qaGenerationSteps(detail);
  const run = validationRun(detail, 'VALIDATE_QA');
  const entries: TerminalEntry[] = [
    { id: `${attempt}-cmd`, kind: 'command', text: t('command', { template: 'QA', n: attempt }) },
    {
      id: `${attempt}-gen-${gen}`,
      kind: STEP_KIND[gen],
      text: t('steps.generateQa'),
      meta: t(`stepStatus.${gen}`),
    },
    {
      id: `${attempt}-qa-${qa}`,
      kind: STEP_KIND[qa],
      text: t('steps.qa'),
      meta:
        run && run.outcome === 'completed'
          ? t('counts', { passed: run.passed, failed: run.failed })
          : t(`stepStatus.${qa}`),
    },
  ];
  if (run?.outcome === 'error') {
    entries.push({ id: `${attempt}-qa-error`, kind: 'fail', text: t('runError') });
  }
  const tail = run ? tailLines(run.logTail) : '';
  if (tail) entries.push({ id: `${attempt}-qa-log`, kind: 'output', text: tail });
  return entries;
}

/** PRODUCT y HR: caso, stakeholder y rúbrica -> revisión semántica. Sin runner. */
function productLog(detail: ChallengeDetail, attempt: number, t: LiveT): TerminalEntry[] {
  const [gen, check] = productGenerationSteps(detail);
  return [
    {
      id: `${attempt}-cmd`,
      kind: 'command',
      text: t('command', { template: detail.template, n: attempt }),
    },
    {
      id: `${attempt}-gen-${gen}`,
      kind: STEP_KIND[gen],
      text: detail.template === 'HR' ? t('steps.generateHr') : t('steps.generateProduct'),
      meta: t(`stepStatus.${gen}`),
    },
    {
      id: `${attempt}-check-${check}`,
      kind: STEP_KIND[check],
      text: t('steps.semantic'),
      meta: t(`stepStatus.${check}`),
    },
  ];
}

/**
 * ACCOUNTING y AUDIT: la IA escribe solo el escenario; la API arma el dataset, siembra los errores,
 * deriva la clave, genera el .xlsx y verifica en código (sin runner) que todo cuadre.
 */
function caseLog(detail: ChallengeDetail, attempt: number, t: LiveT): TerminalEntry[] {
  const [gen, check] = productGenerationSteps(detail);
  const audit = detail.template === 'AUDIT';
  return [
    {
      id: `${attempt}-cmd`,
      kind: 'command',
      text: t('command', { template: detail.template, n: attempt }),
    },
    {
      id: `${attempt}-gen-${gen}`,
      kind: STEP_KIND[gen],
      text: audit ? t('steps.generateAudit') : t('steps.generateAccounting'),
      meta: t(`stepStatus.${gen}`),
    },
    {
      id: `${attempt}-check-${check}`,
      kind: STEP_KIND[check],
      text: audit ? t('steps.buildAudit') : t('steps.buildAccounting'),
      meta: t(`stepStatus.${check}`),
    },
  ];
}

/**
 * Avance ESTIMADO de la generación: la API solo informa la fase (generando o validando) y cuándo
 * empezó, así que el porcentaje sale de la fase y del tiempo transcurrido frente a la duración
 * habitual. Se rotula como estimado y nunca llega a 100 hasta que el servidor confirma.
 */
function GenerationProgress({ detail }: { detail: ChallengeDetail }) {
  const t = useTranslations('jobChallenge.live.progress');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  const validating = detail.status === 'VALIDATING';
  const elapsedSeconds = Math.max(0, Math.round((now - Date.parse(detail.updatedAt)) / 1000));
  const percent = estimatedProgress({
    template: detail.template,
    validating,
    elapsedSeconds,
  });
  const twoPhases = hasValidationPhase(detail.template);
  return (
    <div className="space-y-2 border border-border bg-panel p-4" data-testid="generation-progress">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="label-mono text-amber-text">
          {twoPhases
            ? t('phase', { n: validating ? 2 : 1, total: 2 })
            : t('phase', { n: 1, total: 1 })}
          {' · '}
          {validating ? t('validating') : t('generating')}
        </p>
        <p className="font-mono text-xs tabular-nums text-text-3">
          {t('estimate', { percent })} · {t('elapsed', { time: formatElapsed(elapsedSeconds) })}
        </p>
      </div>
      <SegmentedMeter label={t('meter')} value={percent / 100} segments={20} tone="amber" />
      <p className="text-sm text-text-2">
        {validating ? t('validatingDetail') : t('generatingDetail')}
      </p>
      <p className="text-xs text-text-3">
        {validating ? t('validatingTypical') : t('generatingTypical')}
      </p>
    </div>
  );
}

function LiveView({ detail }: { detail: ChallengeDetail }) {
  const t = useTranslations('jobChallenge.live');
  const entries = useGenerationLog(detail);
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="font-condensed text-2xl font-semibold">{t('title')}</p>
        <p className="text-sm text-text-2">{t('lede')}</p>
      </div>
      <GenerationProgress detail={detail} />
      <TerminalBlock
        title={t('terminalTitle')}
        label={t('terminalLabel')}
        entries={entries}
        live
        liveLabel={t('liveLabel')}
        status={
          <span className="text-code-foreground/70">
            {t('attempt', {
              n: Math.max(1, detail.attempt),
              max: CHALLENGE_MAX_GENERATION_ATTEMPTS,
            })}
          </span>
        }
      />
    </div>
  );
}

function FailedView({
  detail,
  busy,
  onRegenerate,
  sourcePicker,
}: {
  detail: ChallengeDetail;
  busy: boolean;
  onRegenerate: () => void;
  sourcePicker: ReactNode;
}) {
  const t = useTranslations('jobChallenge');
  const tl = useTranslations('jobChallenge.live');
  const entries = useGenerationLog(detail);
  // Generación cortada a propósito al pasar la vacante a entrevista técnica por voz: no hubo
  // intento ni validación ni gasto de IA, así que no se presenta como una falla.
  if (detail.failureReason === 'technical_interview_mode') {
    return (
      <div className="space-y-4">
        <div className="space-y-1">
          <p className="font-condensed text-2xl font-semibold">{t('stopped.title')}</p>
          <p className="max-w-prose text-sm text-text-2">{t('stopped.body')}</p>
        </div>
        <SourceSummary source={detail.source} />
        {sourcePicker}
        <Button onClick={onRegenerate} loading={busy}>
          {busy ? t('regenerating') : t('stopped.action')}
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="font-condensed text-2xl font-semibold">{t('failed.title')}</p>
        <p className="text-sm text-text-2">
          {t('failed.body', { n: Math.max(1, detail.attempt) })}
        </p>
      </div>
      <Notice tone="fail" label={t('failed.reason')}>
        {detail.failureReason ?? t('failed.noReason')}
      </Notice>
      <FailureDetail detail={detail} />
      <TerminalBlock title={tl('terminalTitle')} label={tl('terminalLabel')} entries={entries} />
      <SourceSummary source={detail.source} />
      {sourcePicker}
      <Button onClick={onRegenerate} loading={busy}>
        {busy ? t('regenerating') : t('regenerate')}
      </Button>
    </div>
  );
}

const OWN_FAILURES = ['own_stories_invalid', 'stories_untestable', 'own_tests_invalid'] as const;
type OwnFailure = (typeof OWN_FAILURES)[number];

function isOwnFailure(reason: string | null): reason is OwnFailure {
  return (OWN_FAILURES as readonly (string | null)[]).includes(reason);
}

/**
 * Reto propio: qué corregir, por historia (p. ej. una HU ambigua). El texto viene de la IA o del
 * parser de historias: se pinta como texto plano (React escapa), nunca como HTML.
 */
function FailureDetail({ detail }: { detail: ChallengeDetail }) {
  const t = useTranslations('jobChallenge.failed');
  const reason = detail.failureReason;
  if (!isOwnFailure(reason)) return null;
  const items = detail.failureDetail ?? [];
  return (
    <section
      aria-labelledby={items.length > 0 ? 'own-failure-title' : undefined}
      className="space-y-3"
    >
      <p className="text-sm text-text-2">{t(`reasons.${reason}`)}</p>
      {items.length > 0 ? (
        <>
          <h4 id="own-failure-title" className="label-mono text-text-3">
            {reason === 'own_tests_invalid' ? t('detailTitleTests') : t('detailTitle')}
          </h4>
          <ul className="divide-y divide-border border border-border bg-panel">
            {items.map((item, index) => (
              <li
                key={`${item.storyKey ?? 'all'}-${String(index)}`}
                className="grid grid-cols-1 gap-1 px-3 py-2 text-sm sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-3"
              >
                <span className="font-mono text-xs leading-5 text-amber-text">
                  {item.storyKey ?? t('wholeFile')}
                </span>
                <span className="break-words text-text-2">{item.message}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** CASE de finanzas: botón de descarga del Excel (URL firmada) y la vista de la plantilla. */
function CaseReview({
  detail,
  orgId,
  jobId,
}: {
  detail: ChallengeDetail;
  orgId: string;
  jobId: string;
}) {
  const t = useTranslations('jobChallenge');
  const tf = useTranslations('financeCase');
  const view = detail.template === 'ACCOUNTING' ? detail.accounting : detail.audit;
  if (!view) return <Notice tone="info">{t('review.noCase')}</Notice>;
  const download = view.workbookAvailable ? (
    <WorkbookButton
      fetchUrl={() => challengeApi.workbook(orgId, jobId)}
      label={tf('download')}
      busyLabel={tf('downloading')}
      errorLabel={tf('downloadFailed')}
      hint={tf('downloadHintRecruiter')}
    />
  ) : (
    <Notice tone="info">{tf('workbookPending')}</Notice>
  );
  return detail.template === 'ACCOUNTING' && detail.accounting ? (
    <AccountingReview view={detail.accounting} download={download} />
  ) : detail.audit ? (
    <AuditReview view={detail.audit} download={download} />
  ) : null;
}

function ReviewView({
  detail,
  orgId,
  jobId,
  busy,
  onPublish,
  onRegenerate,
}: {
  detail: ChallengeDetail;
  orgId: string;
  jobId: string;
  busy: 'generate' | 'publish' | null;
  onPublish: () => void;
  onRegenerate: () => void;
}) {
  const t = useTranslations('jobChallenge');
  const tb = useTranslations('challenge');
  const dates = useDateFormat();
  const published = detail.status === 'PUBLISHED';
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div className="space-y-2">
          <p className="font-condensed text-3xl font-semibold leading-tight">
            {detail.title ?? tb('untitled')}
          </p>
          <p className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-text-3">
            <span>{t('review.attempt', { n: Math.max(1, detail.attempt) })}</span>
            {detail.promptVersion ? (
              <span>{t('review.promptVersion', { version: detail.promptVersion })}</span>
            ) : null}
            <span>
              {published && detail.publishedAt
                ? t('published.at', { date: dates.dateTime(detail.publishedAt) })
                : t('updated', { date: dates.dateTime(detail.updatedAt) })}
            </span>
          </p>
          <p className="max-w-prose text-sm text-text-2">
            {published ? t('published.body') : t('review.lede')}
          </p>
          <SourceSummary source={detail.source} />
        </div>
        {published ? null : (
          <div className="flex flex-col gap-2 lg:items-stretch">
            <Button size="lg" onClick={onPublish} disabled={busy !== null}>
              {t('publish')}
            </Button>
            <Button variant="outline" onClick={onRegenerate} disabled={busy !== null}>
              {t('regenerate')}
            </Button>
          </div>
        )}
      </div>

      {/* Solo los retos de código tienen repositorio; los casos (producto, finanzas, RR. HH.) no. */}
      {detail.vacancyRepo || ['API', 'FULLSTACK', 'QA'].includes(detail.template) ? (
        <VacancyRepo orgId={orgId} jobId={jobId} repo={detail.vacancyRepo} />
      ) : null}

      {detail.template === 'ACCOUNTING' || detail.template === 'AUDIT' ? (
        <CaseReview detail={detail} orgId={orgId} jobId={jobId} />
      ) : detail.template === 'HR' ? (
        detail.hr ? (
          <HrCaseReview hr={detail.hr} />
        ) : (
          <Notice tone="info">{t('review.noCase')}</Notice>
        )
      ) : detail.template === 'PRODUCT' ? (
        detail.product ? (
          <>
            <ProductCase content={detail.product} idPrefix="review-case" headingLevel={3} />
            <ProductRubric
              rubric={detail.product.rubric}
              expectedInsights={detail.product.expectedInsights}
            />
          </>
        ) : (
          <Notice tone="info">{t('review.noCase')}</Notice>
        )
      ) : (
        <>
          {detail.template === 'QA' ? (
            <QaValidationSummary detail={detail} />
          ) : (
            <ValidationSummary detail={detail} />
          )}
          <ChallengeBrief
            businessContext={detail.businessContext}
            stories={detail.stories}
            contract={detail.contract}
            headingLevel={3}
          />
          {detail.template === 'QA' && detail.qa ? <QaBugs bugs={detail.qa.bugs} /> : null}
          <HiddenTests detail={detail} />
        </>
      )}
    </div>
  );
}

/**
 * QA: una sola corrida VALIDATE_QA. Los tests de referencia pasan contra la app correcta y cada
 * falla, aplicada sola, rompe al menos uno. Debajo, el resultado por falla si ya llegó.
 */
function QaValidationSummary({ detail }: { detail: ChallengeDetail }) {
  const t = useTranslations('jobChallenge.review');
  const tl = useTranslations('jobChallenge.live');
  const run = validationRun(detail, 'VALIDATE_QA');
  const status = runCheck(run);
  const statusLabel = status === 'ok' ? t('qaOk') : status === 'fail' ? t('notOk') : t('pending');
  const tail = run ? tailLines(run.logTail) : '';
  const bugs = sortBugs(detail.qa?.bugs ?? []);
  return (
    <section aria-labelledby="challenge-validation" className="space-y-3">
      <h3 id="challenge-validation" className="label-mono text-text-3">
        {t('validation')}
      </h3>
      <div className="border border-border bg-panel">
        <CheckRow status={status} statusLabel={statusLabel} title={t('qa')}>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span
              className={
                status === 'ok'
                  ? 'label-mono text-pass'
                  : status === 'fail'
                    ? 'label-mono text-fail'
                    : 'label-mono text-text-3'
              }
            >
              {statusLabel}
            </span>
            {run && run.outcome === 'completed' ? (
              <span className="font-mono text-xs tabular-nums text-text-3">
                {tl('counts', { passed: run.passed, failed: run.failed })}
              </span>
            ) : null}
          </p>
        </CheckRow>
        {bugs.length > 0 ? (
          <ul
            aria-label={t('perBug')}
            className="grid grid-cols-1 gap-px border-t border-border bg-border sm:grid-cols-2 lg:grid-cols-4"
          >
            {bugs.map((bug) => (
              <li
                key={bug.key}
                className="flex items-center justify-between gap-3 bg-panel px-4 py-2"
              >
                <span className="font-mono text-xs text-amber-text">{bug.key}</span>
                <DetectionMark detected={bug.detectedByReference} />
              </li>
            ))}
          </ul>
        ) : null}
        {tail ? (
          <details className="border-t border-border px-4 py-2">
            <summary className="label-mono cursor-pointer py-1 text-text-3 hover:text-foreground">
              {t('showLog')}
            </summary>
            <p className="pt-1 text-xs text-text-3">{t('logHint')}</p>
            <TerminalBlock
              className="mt-2"
              title={t('qa')}
              label={t('showLog')}
              entries={runnerLogEntries(run?.logTail ?? '')}
            />
          </details>
        ) : null}
      </div>
    </section>
  );
}

function runCheck(run: ValidationRun | null): CheckStatus {
  if (!run || run.outcome === 'pending') return 'pending';
  if (run.outcome === 'error' || run.ok === false) return 'fail';
  return 'ok';
}

/** Salida del runner como líneas legibles de la terminal (una por petición de los tests). */
function runnerLogEntries(log: string): TerminalEntry[] {
  return readableRunnerLog(log).map((line, index) => ({
    id: `log-${String(index)}`,
    kind: line.kind,
    text: line.text,
    meta: line.meta,
  }));
}

function ValidationSummary({ detail }: { detail: ChallengeDetail }) {
  const t = useTranslations('jobChallenge.review');
  const tl = useTranslations('jobChallenge.live');
  const rows = [
    { key: 'reference', run: validationRun(detail, 'VALIDATE_REFERENCE'), ok: t('referenceOk') },
    { key: 'template', run: validationRun(detail, 'VALIDATE_TEMPLATE'), ok: t('templateOk') },
  ] as const;
  return (
    <section aria-labelledby="challenge-validation" className="space-y-3">
      <h3 id="challenge-validation" className="label-mono text-text-3">
        {t('validation')}
      </h3>
      <div className="grid grid-cols-1 gap-px border border-border bg-border sm:grid-cols-2">
        {rows.map(({ key, run, ok }) => {
          const status = runCheck(run);
          const statusLabel = status === 'ok' ? ok : status === 'fail' ? t('notOk') : t('pending');
          const tail = run ? tailLines(run.logTail) : '';
          return (
            <div key={key} className="bg-panel">
              <CheckRow status={status} statusLabel={statusLabel} title={t(key)}>
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span
                    className={
                      status === 'ok'
                        ? 'label-mono text-pass'
                        : status === 'fail'
                          ? 'label-mono text-fail'
                          : 'label-mono text-text-3'
                    }
                  >
                    {statusLabel}
                  </span>
                  {run && run.outcome === 'completed' ? (
                    <span className="font-mono text-xs tabular-nums text-text-3">
                      {tl('counts', { passed: run.passed, failed: run.failed })}
                    </span>
                  ) : null}
                </p>
              </CheckRow>
              {tail ? (
                <details className="border-t border-border px-4 py-2">
                  <summary className="label-mono cursor-pointer py-1 text-text-3 hover:text-foreground">
                    {t('showLog')}
                  </summary>
                  <p className="pt-1 text-xs text-text-3">{t('logHint')}</p>
                  <TerminalBlock
                    className="mt-2"
                    title={t(key)}
                    label={t('showLog')}
                    entries={runnerLogEntries(run?.logTail ?? '')}
                  />
                </details>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function HiddenTests({ detail }: { detail: ChallengeDetail }) {
  const t = useTranslations('jobChallenge.review');
  const groups = groupHiddenTests(detail.hiddenTestNames, detail.stories);
  if (groups.length === 0) return null;
  return (
    <section aria-labelledby="challenge-hidden-tests" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="challenge-hidden-tests" className="label-mono text-text-3">
          {t('hiddenTests')}{' '}
          <span className="text-amber-text">
            {t('hiddenTotal', { n: detail.hiddenTestNames.length })}
          </span>
        </h3>
        <p className="text-xs text-text-3">{t('hiddenTestsHint')}</p>
      </div>
      <ol className="divide-y divide-border border border-border bg-panel">
        {groups.map((group) => (
          <li key={group.storyKey} className="space-y-3 px-5 py-4">
            <p className="flex flex-wrap items-baseline gap-2">
              <span className="font-mono text-xs text-amber-text">{group.storyKey}</span>
              {group.title ? <span className="font-medium">{group.title}</span> : null}
            </p>
            <ul className="space-y-2">
              {group.criteria.map((criterion) => (
                <li
                  key={criterion.criterionKey}
                  className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-4"
                >
                  <MonoLabel className="pt-0.5">{criterion.criterionKey}</MonoLabel>
                  <ul className="space-y-1 border-l border-border pl-4">
                    {criterion.names.map((name, index) => (
                      <li
                        key={`${name}-${index}`}
                        className="font-mono text-xs leading-5 text-text-2"
                      >
                        <span aria-hidden className="text-text-3">
                          it(){' '}
                        </span>
                        {displayTestName(name)}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}
