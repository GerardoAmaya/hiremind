'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { CandidateHrCase, HrDeliverableDraft } from '@hiremind/shared';
import {
  Button,
  ReorderControls,
  SelectField,
  Tag,
  TargetSum,
  TextArea,
  TextField,
  WeightDistribution,
  type DistributionTone,
} from '@hiremind/ui';
import {
  deliverableApi,
  deliverableErrorKind,
  type DeliverableErrorKind,
} from '@/lib/api/deliverable';
import type { DeliverableErrors } from '@/lib/deliverable/deliverable';
import {
  emptyAction,
  emptyScorecardRow,
  HR_LIMITS,
  HR_RECOMMENDATIONS,
  hrBackup,
  hrFromDraft,
  hrToDraft,
  moveRow,
  parseWeight,
  validateHr,
  weightTotal,
  type HrEditorState,
  type HrRecommendation,
} from '@/lib/deliverable/hr';
import { HrCaseBrief } from '@/features/challenge/hr-case';
import { RubricWeights } from '@/features/challenge/product-case';
import type { WorkspaceProps } from './candidate-deliverable';
import { useIssueText } from './deliverable-editor';
import { focusErrors, WorkspaceShell, type ErrorTarget } from './stage';
import { useTimedEditor } from './use-timed-editor';

const TITLE_ID = 'deliverable-title';

/** id del campo para una clave de error (`scorecard.1.weight` -> `f-scorecard-1-weight`). */
export const fieldId = (key: string) => `f-${key.replace(/\./g, '-')}`;

function focusSoon(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

const TONES: readonly DistributionTone[] = ['amber', 'candidate', 'text', 'muted'];

/** Reparte 100 en partes enteras iguales (el resto, a las primeras). */
export function splitEvenly(n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor(100 / n);
  return Array.from({ length: n }, (_, i) => base + (i < 100 - base * n ? 1 : 0));
}

/** Entregable de RR. HH.: el caso a la izquierda y el editor estructurado a la derecha. */
export function HrWorkspace({
  deliverable,
  scope,
  onUpdate,
  onRefresh,
  onSessionLost,
}: WorkspaceProps) {
  const t = useTranslations('deliverable.progress');
  const th = useTranslations('deliverable.hr');
  const te = useTranslations('deliverable.errors');
  const issue = useIssueText();
  const hrCase = deliverable.hrCase;

  const ws = useTimedEditor<HrEditorState, HrDeliverableDraft>({
    scope,
    serverDraft: deliverable.hrDraft,
    serverSavedAt: deliverable.savedAt,
    deadlineAt: deliverable.deadlineAt,
    fromDraft: hrFromDraft,
    toDraft: hrToDraft,
    backup: hrBackup,
    save: (draft) => deliverableApi.saveDraft(draft),
    onRefresh,
    onSessionLost,
  });
  const [attempted, setAttempted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<DeliverableErrorKind | null>(null);

  const validation = validateHr(ws.editor);
  const errors: DeliverableErrors = attempted && !validation.ok ? validation.errors : {};
  const fieldLabel = useHrFieldLabel(hrCase);
  const targets: ErrorTarget[] = Object.keys(errors).map((key) => ({
    key,
    href: `#${fieldId(key)}`,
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

  if (!hrCase) return null;

  return (
    <WorkspaceShell
      titleId={TITLE_ID}
      label={t('label')}
      title={hrCase.title}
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
          <HrCaseBrief content={hrCase} idPrefix="ws-hr" headingLevel={2} dense />
          <RubricWeights rubric={hrCase.rubric} idPrefix="ws-hr" />
        </>
      }
      confirm={{
        open: confirming,
        title: t('confirm.title'),
        body: th('confirmBody'),
        confirmLabel: t('confirm.confirm'),
        cancelLabel: t('confirm.cancel'),
        onConfirm: () => void submit(),
        onCancel: () => {
          setConfirming(false);
        },
      }}
    >
      <HrEditor
        state={ws.editor}
        onChange={ws.change}
        errors={errors}
        profiles={hrCase.candidateProfiles}
        readOnly={ws.timeUp}
      />
    </WorkspaceShell>
  );
}

/** Etiqueta legible de una clave de error del editor de RR. HH. (resumen de errores). */
function useHrFieldLabel(hrCase: CandidateHrCase | null) {
  const t = useTranslations('deliverable.hr.editor');
  return (key: string): string => {
    const [head, index, field] = key.split('.');
    const n = Number(index) + 1;
    switch (head) {
      case 'scorecard':
        return index === undefined
          ? t('scorecard')
          : `${t('competencyN', { n })} · ${t(`fields.${field ?? 'competency'}` as 'fields.competency')}`;
      case 'assessment': {
        if (index === undefined) return t('assessment');
        const profile = hrCase?.candidateProfiles[Number(index)];
        return `${profile?.name ?? `P-${n}`} · ${t(`fields.${field ?? 'rationale'}` as 'fields.rationale')}`;
      }
      case 'actionPlan':
        return index === undefined
          ? t('actionPlan')
          : `${t('actionN', { n })} · ${t(`fields.${field ?? 'action'}` as 'fields.action')}`;
      default:
        return t(`fields.${head ?? 'mission'}` as 'fields.mission');
    }
  };
}

function LineList({
  id,
  label,
  hint,
  value,
  error,
  rows = 3,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  error: string | undefined;
  rows?: number;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('deliverable.editor');
  const items = value.split(/\r?\n/).filter((line) => line.trim() !== '').length;
  return (
    <TextArea
      id={id}
      label={label}
      hint={hint ?? t('onePerLine')}
      rows={rows}
      value={value}
      error={error}
      aside={<span className="font-mono text-xs text-text-3">{t('items', { n: items })}</span>}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}

/**
 * Editor de RR. HH.: perfil del puesto, scorecard con pesos que deben sumar 100 (barra de 100 celdas
 * y lectura en vivo), evaluación de los tres perfiles y plan de acción. Competencias y acciones se
 * reordenan con los mismos controles que las historias de PRODUCT.
 */
export function HrEditor({
  state,
  onChange,
  errors,
  profiles,
  readOnly,
}: {
  state: HrEditorState;
  onChange: (next: HrEditorState) => void;
  errors: DeliverableErrors;
  profiles: CandidateHrCase['candidateProfiles'];
  readOnly: boolean;
}) {
  const t = useTranslations('deliverable.hr.editor');
  const issue = useIssueText();
  const err = (key: string) => issue(errors[key]);
  const [announcement, setAnnouncement] = useState('');
  const total = weightTotal(state.scorecard);
  const missing = HR_LIMITS.weightTotal - total;

  const patchScore = (index: number, patch: Partial<HrEditorState['scorecard'][number]>) => {
    onChange({
      ...state,
      scorecard: state.scorecard.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    });
  };
  const patchAction = (index: number, patch: Partial<HrEditorState['actionPlan'][number]>) => {
    onChange({
      ...state,
      actionPlan: state.actionPlan.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    });
  };

  return (
    <fieldset disabled={readOnly} className="min-w-0 space-y-10 disabled:opacity-90">
      <legend className="sr-only">{t('legend')}</legend>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {/* 1 · Perfil del puesto */}
      <section aria-labelledby="hr-profile-title" className="space-y-5">
        <h2 id="hr-profile-title" className="label-mono text-text-3">
          <span className="mr-2 text-amber-text">01</span>
          {t('jobProfile')}
        </h2>
        <TextArea
          id={fieldId('mission')}
          label={t('fields.mission')}
          hint={t('missionHint')}
          rows={3}
          maxLength={1000}
          value={state.mission}
          error={err('mission')}
          onChange={(event) => {
            onChange({ ...state, mission: event.target.value });
          }}
        />
        <div className="grid gap-5 xl:grid-cols-2">
          {(['responsibilities', 'requirements'] as const).map((field) => (
            <LineList
              key={field}
              id={fieldId(field)}
              label={t(`fields.${field}`)}
              rows={5}
              value={state[field]}
              error={err(field)}
              onChange={(value) => {
                onChange({ ...state, [field]: value });
              }}
            />
          ))}
        </div>
        <LineList
          id={fieldId('niceToHave')}
          label={t('fields.niceToHave')}
          value={state.niceToHave}
          error={err('niceToHave')}
          onChange={(value) => {
            onChange({ ...state, niceToHave: value });
          }}
        />
      </section>

      {/* 2 · Scorecard */}
      <section aria-labelledby={fieldId('scorecard')} className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2
            id={fieldId('scorecard')}
            tabIndex={-1}
            className="label-mono text-text-3 focus:outline-none"
          >
            <span className="mr-2 text-amber-text">02</span>
            {t('scorecard')}{' '}
            <span className="text-amber-text">
              {state.scorecard.length}/{HR_LIMITS.scorecardMax}
            </span>
          </h2>
          <p className="text-xs text-text-3">
            {t('scorecardHint', { min: HR_LIMITS.scorecardMin })}
          </p>
        </div>
        <div className="space-y-2 border border-border bg-panel p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TargetSum
              total={total}
              target={HR_LIMITS.weightTotal}
              unit="%"
              label={t('weightsLabel')}
              status={
                missing === 0
                  ? t('weightsOk')
                  : missing > 0
                    ? t('weightsMissing', { n: missing })
                    : t('weightsOver', { n: -missing })
              }
            />
            <Button
              variant="ghost"
              size="sm"
              disabled={readOnly || state.scorecard.length === 0}
              onClick={() => {
                const even = splitEvenly(state.scorecard.length);
                onChange({
                  ...state,
                  scorecard: state.scorecard.map((row, i) => ({
                    ...row,
                    weight: String(even[i] ?? 0),
                  })),
                });
                setAnnouncement(t('splitDone'));
              }}
            >
              {t('splitEvenly')}
            </Button>
          </div>
          <WeightDistribution
            label={t('weightsBar', {
              summary: state.scorecard
                .map(
                  (row, i) =>
                    `${row.competency || t('competencyN', { n: i + 1 })} ${parseWeight(row.weight) ?? 0}%`,
                )
                .join(', '),
              total,
            })}
            parts={state.scorecard.map((row, i) => ({
              key: row.id,
              label: row.competency,
              value: parseWeight(row.weight) ?? 0,
              tone: TONES[i % TONES.length] ?? 'amber',
            }))}
          />
          {errors.scorecard ? (
            <p className="font-mono text-xs text-fail">
              <span className="mr-2 font-medium">ERR</span>
              {err('scorecard')}
            </p>
          ) : null}
        </div>
        <ol className="space-y-3">
          {state.scorecard.map((row, index) => {
            const name = row.competency.trim() || t('competencyN', { n: index + 1 });
            const base = `scorecard.${index}`;
            return (
              <li key={row.id} className="space-y-4 border border-border bg-panel p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="flex items-baseline gap-3">
                    <span className="font-mono text-2xl font-medium leading-none tabular-nums text-amber-text">
                      C{index + 1}
                    </span>
                    <span className="label-mono text-text-3">
                      {t('competencyN', { n: index + 1 })}
                    </span>
                  </p>
                  <div className="flex items-center gap-2">
                    <ReorderControls
                      index={index}
                      count={state.scorecard.length}
                      disabled={readOnly}
                      onMove={(delta) => {
                        onChange({ ...state, scorecard: moveRow(state.scorecard, index, delta) });
                        setAnnouncement(
                          t('moved', { name, n: index + delta + 1, total: state.scorecard.length }),
                        );
                        focusSoon(`${row.id}-${delta < 0 ? 'up' : 'down'}`);
                      }}
                      upLabel={t('moveUp', { name })}
                      downLabel={t('moveDown', { name })}
                      handleLabel={t('handle', { name })}
                      upId={`${row.id}-up`}
                      downId={`${row.id}-down`}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={readOnly || state.scorecard.length <= 1}
                      aria-label={t('remove', { name })}
                      onClick={() => {
                        onChange({
                          ...state,
                          scorecard: state.scorecard.filter((_, i) => i !== index),
                        });
                        setAnnouncement(t('removed', { name }));
                        focusSoon('hr-add-competency');
                      }}
                    >
                      ✕
                    </Button>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
                  <TextField
                    id={fieldId(`${base}.competency`)}
                    label={t('fields.competency')}
                    maxLength={80}
                    value={row.competency}
                    error={err(`${base}.competency`)}
                    onChange={(event) => {
                      patchScore(index, { competency: event.target.value });
                    }}
                  />
                  <TextField
                    id={fieldId(`${base}.weight`)}
                    label={t('fields.weight')}
                    inputMode="numeric"
                    maxLength={3}
                    className="[&_input]:text-right [&_input]:tabular-nums"
                    trailing={
                      <span className="pr-3 font-mono text-xs text-code-foreground/60">%</span>
                    }
                    value={row.weight}
                    error={err(`${base}.weight`)}
                    onChange={(event) => {
                      patchScore(index, { weight: event.target.value.replace(/[^\d]/g, '') });
                    }}
                  />
                </div>
                <div className="grid gap-4 xl:grid-cols-2">
                  <LineList
                    id={fieldId(`${base}.indicators`)}
                    label={t('fields.indicators')}
                    hint={t('indicatorsHint')}
                    value={row.indicators}
                    error={err(`${base}.indicators`)}
                    onChange={(value) => {
                      patchScore(index, { indicators: value });
                    }}
                  />
                  <LineList
                    id={fieldId(`${base}.questions`)}
                    label={t('fields.questions')}
                    hint={t('questionsHint')}
                    value={row.questions}
                    error={err(`${base}.questions`)}
                    onChange={(value) => {
                      patchScore(index, { questions: value });
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
        <Button
          id="hr-add-competency"
          variant="outline"
          disabled={readOnly || state.scorecard.length >= HR_LIMITS.scorecardMax}
          onClick={() => {
            const row = emptyScorecardRow();
            onChange({ ...state, scorecard: [...state.scorecard, row] });
            focusSoon(fieldId(`scorecard.${state.scorecard.length}.competency`));
          }}
        >
          + {t('addCompetency')}
        </Button>
      </section>

      {/* 3 · Evaluación de los perfiles */}
      <section aria-labelledby={fieldId('assessment')} className="space-y-4">
        <h2
          id={fieldId('assessment')}
          tabIndex={-1}
          className="label-mono text-text-3 focus:outline-none"
        >
          <span className="mr-2 text-amber-text">03</span>
          {t('assessment')}
        </h2>
        <ol className="space-y-3">
          {state.assessment.map((row, index) => {
            const profile = profiles.find((p) => p.ref === row.profileRef);
            const base = `assessment.${index}`;
            return (
              <li key={row.profileRef} className="space-y-4 border border-border bg-panel p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-condensed text-xl font-medium">
                    {profile?.name ?? row.profileRef}
                    {profile ? (
                      <span className="ml-2 text-sm font-normal text-text-3">
                        {profile.headline}
                      </span>
                    ) : null}
                  </p>
                  <Tag tone="candidate">{row.profileRef}</Tag>
                </div>
                <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
                  <SelectField
                    id={fieldId(`${base}.recommendation`)}
                    label={t('fields.recommendation')}
                    value={row.recommendation}
                    error={err(`${base}.recommendation`)}
                    onChange={(event) => {
                      onChange({
                        ...state,
                        assessment: state.assessment.map((a, i) =>
                          i === index
                            ? { ...a, recommendation: event.target.value as HrRecommendation | '' }
                            : a,
                        ),
                      });
                    }}
                  >
                    <option value="">{t('choose')}</option>
                    {HR_RECOMMENDATIONS.map((value) => (
                      <option key={value} value={value}>
                        {t(`recommendations.${value}`)}
                      </option>
                    ))}
                  </SelectField>
                  <TextArea
                    id={fieldId(`${base}.rationale`)}
                    label={t('fields.rationale')}
                    hint={t('rationaleHint')}
                    rows={3}
                    maxLength={2000}
                    value={row.rationale}
                    error={err(`${base}.rationale`)}
                    onChange={(event) => {
                      onChange({
                        ...state,
                        assessment: state.assessment.map((a, i) =>
                          i === index ? { ...a, rationale: event.target.value } : a,
                        ),
                      });
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {/* 4 · Plan de acción */}
      <section aria-labelledby={fieldId('actionPlan')} className="space-y-4">
        <h2
          id={fieldId('actionPlan')}
          tabIndex={-1}
          className="label-mono text-text-3 focus:outline-none"
        >
          <span className="mr-2 text-amber-text">04</span>
          {t('actionPlan')}{' '}
          <span className="text-amber-text">
            {state.actionPlan.length}/{HR_LIMITS.actionsMax}
          </span>
        </h2>
        <ol className="space-y-3">
          {state.actionPlan.map((row, index) => {
            const name = row.action.trim() || t('actionN', { n: index + 1 });
            const base = `actionPlan.${index}`;
            return (
              <li
                key={row.id}
                className="grid gap-3 border-l-2 border-candidate/60 bg-panel py-3 pl-4 pr-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-candidate">
                    {t('actionN', { n: index + 1 })}
                  </span>
                  <div className="flex items-center gap-2">
                    <ReorderControls
                      index={index}
                      count={state.actionPlan.length}
                      disabled={readOnly}
                      onMove={(delta) => {
                        onChange({ ...state, actionPlan: moveRow(state.actionPlan, index, delta) });
                        focusSoon(`${row.id}-${delta < 0 ? 'up' : 'down'}`);
                      }}
                      upLabel={t('moveUp', { name })}
                      downLabel={t('moveDown', { name })}
                      handleLabel={t('handle', { name })}
                      upId={`${row.id}-up`}
                      downId={`${row.id}-down`}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={readOnly || state.actionPlan.length <= 1}
                      aria-label={t('remove', { name })}
                      onClick={() => {
                        onChange({
                          ...state,
                          actionPlan: state.actionPlan.filter((_, i) => i !== index),
                        });
                        focusSoon('hr-add-action');
                      }}
                    >
                      ✕
                    </Button>
                  </div>
                </div>
                <TextField
                  id={fieldId(`${base}.action`)}
                  label={t('fields.action')}
                  maxLength={300}
                  value={row.action}
                  error={err(`${base}.action`)}
                  onChange={(event) => {
                    patchAction(index, { action: event.target.value });
                  }}
                />
                <TextArea
                  id={fieldId(`${base}.rationale`)}
                  label={t('fields.actionRationale')}
                  rows={2}
                  maxLength={1000}
                  value={row.rationale}
                  error={err(`${base}.rationale`)}
                  onChange={(event) => {
                    patchAction(index, { rationale: event.target.value });
                  }}
                />
              </li>
            );
          })}
        </ol>
        <Button
          id="hr-add-action"
          variant="outline"
          disabled={readOnly || state.actionPlan.length >= HR_LIMITS.actionsMax}
          onClick={() => {
            onChange({ ...state, actionPlan: [...state.actionPlan, emptyAction()] });
            focusSoon(fieldId(`actionPlan.${state.actionPlan.length}.action`));
          }}
        >
          + {t('addAction')}
        </Button>
      </section>
    </fieldset>
  );
}
