'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import {
  STACK_ITEM_MAX_LENGTH,
  STACK_MAX_ITEMS,
  type EvaluationMode,
  type JobCategory,
  type Locale,
  type Persona,
} from '@hiremind/shared';
import {
  Button,
  Checkbox,
  ChoiceTiles,
  MonoLabel,
  Notice,
  PageHeader,
  SegmentedControl,
  Stepper,
  Tag,
  TextArea,
  TextField,
} from '@hiremind/ui';
import { useApiErrorText, useFieldErrorText } from '@/features/auth/use-form';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { hiringApi } from '@/lib/api/hiring';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import type { FieldErrors } from '@/lib/forms/field-errors';
import {
  applyDraft,
  buildJobInput,
  emptyJobForm,
  isTechnicalInterview,
  JOB_STEPS,
  jobRejection,
  keepMatchingPersonas,
  withDefaultPersonas,
  parseStack,
  stackProblem,
  personasFor,
  selectCategory,
  templatesFor,
  validateJobStep,
  type JobField,
  type JobForm,
} from '@/lib/hiring/job-form';
import { postingFieldOf, type PostingForm } from '@/lib/hiring/posting-form';
import { technicalContextOf } from '@/lib/hiring/technical-questions';
import { checkWeights, type RoundKey } from '@/lib/hiring/weights';
import { isLocale } from '@/i18n/locale';
import { CategoryPicker } from './category-picker';
import { JobAssistant } from './job-assistant';
import { JobPostingFields } from './job-posting-fields';
import { PersonaPicker } from './persona-picker';
import { TechnicalQuestionEditor } from './technical-question-editor';
import { BehavioralQuestionEditor } from './behavioral-question-editor';
import { TechnicalQuestionsPicker } from './technical-questions-picker';
import { TechnicalWeightsEditor } from './technical-weights-editor';
import { WeightsEditor } from './weights-editor';

const STEPS = JOB_STEPS;
const MINUTES = ['45', '60', '90', '120'] as const;
const MODES = ['CHALLENGE', 'TECHNICAL_INTERVIEW'] as const satisfies readonly EvaluationMode[];
const EVALUATION_STEP = STEPS.indexOf('evaluation');

/**
 * Asistente de vacante en 4 pasos: datos, evaluación técnica (reto o entrevista técnica con sus
 * preguntas), rondas y pesos (según el modo) y entrevistadores.
 */
export function JobWizard() {
  const t = useTranslations('jobWizard');
  const { organization } = useSession();
  const personas = useResource(`personas:${organization.id}`, (signal) =>
    hiringApi.listPersonas(organization.id, signal),
  );

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede')}
        actions={
          <Link
            href="/app/jobs"
            className="font-mono text-xs uppercase tracking-[0.12em] text-text-2 hover:text-foreground"
          >
            ← {t('back')}
          </Link>
        }
      />
      <LoadState resource={personas.state} onRetry={personas.reload} loadingLabel={t('loading')}>
        {(list) => <Wizard orgId={organization.id} personas={list} />}
      </LoadState>
    </div>
  );
}

function Wizard({ orgId, personas }: { orgId: string; personas: Persona[] }) {
  const t = useTranslations('jobWizard');
  const tl = useTranslations('jobs.levels');
  const tj = useTranslations('jobs');
  const tc = useTranslations('common');
  const fieldText = useFieldErrorText();
  const apiErrorText = useApiErrorText();
  const router = useRouter();
  const uiLocale = useLocale();
  const reduce = useReducedMotion() ?? false;

  // Los entrevistadores llegan preseleccionados (el primero de cada ronda para el idioma).
  const [form, setForm] = useState<JobForm>(() =>
    withDefaultPersonas(emptyJobForm(isLocale(uiLocale) ? uiLocale : 'es'), personas),
  );
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState(1);
  const [errors, setErrors] = useState<FieldErrors<JobField>>({});
  const [lastEdited, setLastEdited] = useState<RoundKey>('behavioral');
  const [saving, setSaving] = useState<'DRAFT' | 'OPEN' | null>(null);
  const [saveError, setSaveError] = useState<ApiErrorCode | 'rejected' | null>(null);
  const [aiFilled, setAiFilled] = useState(false);

  const patch = (next: Partial<JobForm>) => {
    setForm((current) => ({ ...current, ...next }));
    // El error de un campo se borra en cuanto se toca.
    setErrors((current) => {
      const copy = { ...current };
      for (const key of Object.keys(next)) {
        delete copy[(key === 'stackText' ? 'stack' : key) as JobField];
      }
      return copy;
    });
  };

  // Datos de publicación: cada cambio borra el error del campo del contrato que lo contiene.
  const patchPosting = (next: Partial<PostingForm>) => {
    setForm((current) => ({ ...current, posting: { ...current.posting, ...next } }));
    setErrors((current) => {
      const copy = { ...current };
      for (const key of Object.keys(next)) delete copy[postingFieldOf(key)];
      return copy;
    });
  };

  const focusStepHeading = () => {
    requestAnimationFrame(() => document.getElementById('wizard-step-title')?.focus());
  };

  const goTo = (index: number) => {
    setDirection(index > step ? 1 : -1);
    setStep(index);
    focusStepHeading();
  };

  /** Valida el paso con el esquema del contrato; devuelve true si se puede avanzar. */
  const validateStep = (index: number): boolean => {
    // Pesos del reto: el editor muestra la suma y el bloqueo en vivo (sin errores por campo).
    if (STEPS[index] === 'rounds' && !isTechnicalInterview(form)) {
      return checkWeights(form.weights).ok;
    }
    const result = validateJobStep(form, index);
    if (result.ok) {
      setErrors({});
      return true;
    }
    setErrors(result.errors);
    // Foco al primer campo con error.
    const first = Object.keys(result.errors)[0];
    if (first) {
      requestAnimationFrame(() => {
        const target = document.querySelector<HTMLElement>(`[data-field="${first}"]`);
        target?.focus();
      });
    }
    return false;
  };

  const next = () => {
    if (validateStep(step)) goTo(step + 1);
  };

  const save = async (status: 'DRAFT' | 'OPEN') => {
    for (let i = 0; i < STEPS.length; i++) {
      if (!validateStep(i)) {
        if (i !== step) goTo(i);
        return;
      }
    }
    const parsed = buildJobInput(form, status);
    if (!parsed.success) return;
    setSaving(status);
    setSaveError(null);
    try {
      const job = await hiringApi.createJob(orgId, parsed.data);
      router.push(`/app/jobs/${job.id}`);
    } catch (error) {
      setSaving(null);
      // 422: la API rechazó la combinación categoría/plantilla; se marca el campo y se vuelve a su paso.
      const rejected = isApiError(error) ? jobRejection(error) : null;
      if (rejected) {
        setSaveError('rejected');
        setErrors({ [rejected]: { kind: 'invalid' } });
        goTo(rejected === 'category' ? 0 : EVALUATION_STEP);
        return;
      }
      setSaveError(isApiError(error) ? error.code : 'internal');
      requestAnimationFrame(() => document.getElementById('wizard-save-error')?.focus());
    }
  };

  const changeCategory = (category: JobCategory) => {
    setForm((current) => selectCategory(current, category));
    setSaveError(null);
    setErrors((current) => {
      const copy = { ...current };
      delete copy.category;
      delete copy.template;
      return copy;
    });
  };

  const changeLanguage = (language: Locale) => {
    // Al cambiar de idioma se sueltan los que ya no encajan y queda elegido el primero del nuevo.
    setForm((current) =>
      withDefaultPersonas(keepMatchingPersonas({ ...current, language }, personas), personas),
    );
  };

  const behavioral = personasFor(personas, 'BEHAVIORAL', form.language);
  const defense = personasFor(personas, 'DEFENSE', form.language);
  const stack = parseStack(form.stackText);
  const problem = stackProblem(stack);
  const stackError =
    problem?.kind === 'tooMany'
      ? t('data.stackTooMany', { max: STACK_MAX_ITEMS })
      : problem?.kind === 'tooLong'
        ? t('data.stackTooLong', {
            item: problem.item.length > 40 ? `${problem.item.slice(0, 40)}…` : problem.item,
            max: STACK_ITEM_MAX_LENGTH,
          })
        : t('data.stackRequired');
  const weightsOk = checkWeights(form.weights).ok;
  const err = (field: JobField) => fieldText(errors[field]);
  const templates = templatesFor(form.category);
  const technical = isTechnicalInterview(form);
  const technicalContext = technicalContextOf({
    title: form.title,
    description: form.description,
    level: form.level,
    stack,
    category: form.category,
    language: form.language,
  });
  const rejectedNotice =
    saveError === 'rejected' ? (
      <Notice id="wizard-save-error" tone="fail">
        {errors.category ? t('category.rejected') : t('challenge.rejected')}
      </Notice>
    ) : null;

  let body: ReactNode;
  switch (STEPS[step]) {
    case 'data':
      body = (
        <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <div className="space-y-5">
            {rejectedNotice}
            <CategoryPicker
              value={form.category}
              onChange={changeCategory}
              error={errors.category ? t('category.unavailable') : undefined}
            />
            {aiFilled ? (
              <Notice tone="info" label={t('data.aiTag')}>
                {t('data.aiFilled')}
              </Notice>
            ) : null}
            <TextField
              id="job-title"
              data-field="title"
              label={t('data.title')}
              value={form.title}
              maxLength={120}
              required
              error={err('title')}
              onChange={(event) => {
                patch({ title: event.target.value });
              }}
            />
            <TextArea
              id="job-description"
              data-field="description"
              label={t('data.description')}
              hint={t('data.descriptionHint')}
              value={form.description}
              maxLength={8000}
              rows={8}
              required
              error={err('description')}
              onChange={(event) => {
                patch({ description: event.target.value });
              }}
            />
            <TextField
              id="job-stack"
              data-field="stack"
              label={t('data.stack')}
              hint={t('data.stackHint')}
              placeholder="TypeScript, NestJS, PostgreSQL"
              value={form.stackText}
              required
              error={errors.stack ? stackError : undefined}
              onChange={(event) => {
                patch({ stackText: event.target.value });
              }}
            />
            {stack.length > 0 ? (
              <ul aria-label={t('data.stackPreview')} className="flex flex-wrap gap-1.5">
                {stack.map((item) => (
                  <li key={item}>
                    <Tag tone="candidate">{item}</Tag>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <SegmentedControl
                name="job-level"
                legend={t('data.level')}
                value={form.level}
                onChange={(level) => {
                  patch({ level });
                }}
                options={(['JUNIOR', 'MID', 'SENIOR'] as const).map((value) => ({
                  value,
                  label: tl(value),
                }))}
              />
              <SegmentedControl
                name="job-language"
                legend={t('data.language')}
                value={form.language}
                onChange={changeLanguage}
                options={(['es', 'en'] as const).map((value) => ({
                  value,
                  label: tc(`languages.${value}`),
                  detail: t(`data.languageDetail.${value}`),
                }))}
              />
            </div>
            <JobPostingFields
              idPrefix="job-posting"
              value={form.posting}
              onChange={patchPosting}
              errors={{
                location: errors.location !== undefined,
                salary: errors.salary !== undefined || errors.showSalary !== undefined,
                responsibilities: errors.responsibilities !== undefined,
                requirements: errors.requirements !== undefined,
                benefits: errors.benefits !== undefined,
              }}
            />
          </div>
          <JobAssistant
            orgId={orgId}
            language={form.language}
            onDraft={(draft) => {
              setForm((current) => applyDraft(current, draft));
              setErrors({});
              setAiFilled(true);
            }}
          />
        </div>
      );
      break;
    case 'rounds':
      body = technical ? (
        <div className="space-y-8">
          <TechnicalWeightsEditor
            weights={form.technicalInterviewWeights}
            onChange={(technicalInterviewWeights) => {
              patch({ technicalInterviewWeights });
            }}
          />
          <p className="border-l-2 border-border pl-3 text-sm text-text-2">
            {t('technicalWeights.noShortQuestions')}
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          <WeightsEditor
            weights={form.weights}
            onChange={(weights) => {
              patch({ weights });
            }}
            lastEdited={lastEdited}
            onEdit={setLastEdited}
            template={form.template}
          />
          <TechnicalQuestionsPicker
            value={form.technicalQuestions}
            writtenCount={form.behavioralTechnicalQuestions.length}
            onChange={(technicalQuestions) => {
              patch({ technicalQuestions });
            }}
          />
          <div data-field="behavioralTechnicalQuestions" tabIndex={-1}>
            <BehavioralQuestionEditor
              orgId={orgId}
              context={technicalContext}
              rows={form.behavioralTechnicalQuestions}
              error={errors.behavioralTechnicalQuestions !== undefined}
              onChange={(behavioralTechnicalQuestions) => {
                patch({ behavioralTechnicalQuestions });
              }}
            />
          </div>
        </div>
      );
      break;
    case 'evaluation':
      body = (
        <div className="space-y-8">
          {rejectedNotice}
          <ChoiceTiles
            name="job-evaluation-mode"
            legend={t('mode.legend')}
            hint={t('mode.hint')}
            columns={2}
            value={form.evaluationMode}
            onChange={(evaluationMode) => {
              patch({ evaluationMode });
            }}
            options={MODES.map((value) => ({
              value,
              label: t(`mode.options.${value}.label`),
              description: t(`mode.options.${value}.description`),
              icon: <ModeGlyph mode={value} />,
            }))}
          />
          {technical ? (
            <div data-field="technicalInterviewQuestions" tabIndex={-1} className="space-y-3">
              <h3 className="font-condensed text-xl font-medium">{t('technical.title')}</h3>
              <p className="max-w-2xl text-sm text-text-2">{t('technical.lede')}</p>
              <TechnicalQuestionEditor
                orgId={orgId}
                context={technicalContext}
                rows={form.technicalInterviewQuestions}
                onChange={(technicalInterviewQuestions) => {
                  patch({ technicalInterviewQuestions });
                }}
                error={errors.technicalInterviewQuestions !== undefined}
              />
            </div>
          ) : (
            <ChallengeSettings>
              {templates.length > 1 ? (
                <SegmentedControl
                  name="job-template"
                  legend={t('challenge.template')}
                  value={form.template}
                  onChange={(template) => {
                    patch({ template });
                  }}
                  options={templates.map((value) => ({
                    value,
                    label: tj(`templates.${value}`),
                    detail: t(`challenge.templates.${value}`),
                  }))}
                />
              ) : (
                // Una sola plantilla para la categoría: queda elegida sola y se muestra como lectura.
                <div className="space-y-1.5">
                  <p className="label-mono text-text-2">{t('challenge.template')}</p>
                  <div className="flex flex-wrap items-center gap-3 border border-border bg-inset px-3 py-2.5">
                    <span className="font-mono text-xs uppercase tracking-[0.12em] text-amber-text">
                      ■ {tj(`templates.${form.template}`)}
                    </span>
                    <span className="text-xs text-text-3">
                      {t(`challenge.templates.${form.template}`)}
                    </span>
                    <span className="label-mono ml-auto text-text-3">
                      {t('challenge.autoSelected')}
                    </span>
                  </div>
                </div>
              )}
              {errors.template ? (
                <p className="font-mono text-xs text-fail">
                  <span className="mr-2 font-medium">ERR</span>
                  {t('challenge.templateNotAllowed')}
                </p>
              ) : null}
              <SegmentedControl
                name="job-minutes"
                legend={t('challenge.minutes')}
                value={String(form.challengeMinutes) as (typeof MINUTES)[number]}
                onChange={(value) => {
                  patch({ challengeMinutes: Number(value) });
                }}
                options={MINUTES.map((value) => ({
                  value,
                  label: t('challenge.minutesValue', { n: Number(value) }),
                }))}
              />
              <Checkbox
                id="job-ai-allowed"
                checked={form.aiAllowed}
                onChange={(event) => {
                  patch({ aiAllowed: event.target.checked });
                }}
                label={t('challenge.aiAllowed')}
                detail={t('challenge.aiAllowedDetail')}
              />
              <div className="space-y-1 border border-dashed border-border p-5">
                <MonoLabel className="block">{t('challenge.testsLabel')}</MonoLabel>
                <p className="font-condensed text-xl font-medium">
                  {t(`challenge.validation.${form.template}.title`)}
                </p>
                <p className="max-w-xl text-sm text-text-2">
                  {t(`challenge.validation.${form.template}.body`)}
                </p>
              </div>
            </ChallengeSettings>
          )}
        </div>
      );
      break;
    case 'interviewers':
      body = (
        <div className="space-y-8">
          <p className="text-sm text-text-2">
            {t('personas.filtered', { language: tc(`languages.${form.language}`) })}
          </p>
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            <PersonaPicker
              name="behavioralPersonaId"
              legend={t('personas.behavioral')}
              personas={behavioral}
              value={form.behavioralPersonaId}
              error={err('behavioralPersonaId') ? t('personas.required') : undefined}
              onChange={(id) => {
                patch({ behavioralPersonaId: id });
              }}
            />
            <PersonaPicker
              name="defensePersonaId"
              legend={technical ? t('personas.technical') : t('personas.defense')}
              personas={defense}
              value={form.defensePersonaId}
              error={err('defensePersonaId') ? t('personas.required') : undefined}
              onChange={(id) => {
                patch({ defensePersonaId: id });
              }}
            />
          </div>
          {saveError && saveError !== 'rejected' ? (
            <Notice id="wizard-save-error" tone="fail">
              {apiErrorText(saveError)}
            </Notice>
          ) : null}
        </div>
      );
      break;
    default:
      body = null;
  }

  const last = step === STEPS.length - 1;
  // En TECHNICAL_INTERVIEW el paso de rondas pondera solo dos partes.
  const stepCopy =
    STEPS[step] === 'rounds' && technical ? 'roundsTechnical' : (STEPS[step] ?? 'data');

  return (
    <div className="space-y-8">
      <div data-tour="wizard-steps">
        <Stepper
          label={t('stepsLabel')}
          current={step}
          onSelect={goTo}
          steps={STEPS.map((id) => ({ id, label: t(`steps.${id}`) }))}
        />
      </div>

      <section aria-labelledby="wizard-step-title" className="space-y-6">
        <div className="space-y-1">
          <MonoLabel className="block text-amber-text">
            {t('stepOf', { n: step + 1, total: STEPS.length })}
          </MonoLabel>
          <h2
            id="wizard-step-title"
            tabIndex={-1}
            className="font-condensed text-3xl font-semibold focus:outline-none"
          >
            {t(`titles.${stepCopy}`)}
          </h2>
          <p className="max-w-2xl text-text-2">{t(`ledes.${stepCopy}`)}</p>
        </div>

        <AnimatePresence mode="wait" initial={false} custom={direction}>
          <motion.div
            key={step}
            custom={direction}
            initial={reduce ? false : { opacity: 0, x: 24 * direction }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, x: -16 * direction }}
            transition={{ duration: reduce ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            {body}
          </motion.div>
        </AnimatePresence>
      </section>

      <footer className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background px-4 py-4 sm:-mx-8 sm:px-8 lg:-mx-10 lg:px-10">
        <Button
          variant="ghost"
          onClick={() => {
            goTo(step - 1);
          }}
          disabled={step === 0 || saving !== null}
        >
          ← {t('prev')}
        </Button>
        <div className="flex flex-wrap items-center gap-3">
          {STEPS[step] === 'rounds' && !technical && !weightsOk ? (
            <span className="font-mono text-xs text-fail">{t('weights.blocker')}</span>
          ) : null}
          {last ? (
            <>
              <Button
                variant="outline"
                onClick={() => void save('DRAFT')}
                loading={saving === 'DRAFT'}
                disabled={saving !== null}
              >
                {t('saveDraft')}
              </Button>
              <Button
                onClick={() => void save('OPEN')}
                loading={saving === 'OPEN'}
                disabled={saving !== null}
              >
                {t('publish')}
              </Button>
            </>
          ) : (
            <Button onClick={next} disabled={STEPS[step] === 'rounds' && !technical && !weightsOk}>
              {t('next')} →
            </Button>
          )}
        </div>
      </footer>
    </div>
  );
}

/** Ajustes del reto (plantilla, duración, IA permitida) dentro del paso de evaluación técnica. */
function ChallengeSettings({ children }: { children: ReactNode }) {
  const t = useTranslations('jobWizard');
  return (
    <div className="space-y-6">
      <h3 className="font-condensed text-xl font-medium">{t('challenge.title')}</h3>
      {children}
    </div>
  );
}

/** Ícono de cada modo (SVG en línea, decorativo). */
function ModeGlyph({ mode }: { mode: EvaluationMode }) {
  return mode === 'CHALLENGE' ? (
    <svg viewBox="0 0 24 24" aria-hidden className="size-5" fill="none" stroke="currentColor">
      <path d="M8 6 3 12l5 6M16 6l5 6-5 6M14 4l-4 16" strokeWidth="1.5" strokeLinecap="square" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" aria-hidden className="size-5" fill="none" stroke="currentColor">
      <path
        d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3"
        strokeWidth="1.5"
        strokeLinecap="square"
      />
    </svg>
  );
}
