'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { CandidateInterview } from '@hiremind/shared';
import { Button, Checkbox, HudFrame, MonoLabel, Notice, Skeleton, StatusChip } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useDateFormat } from '@/features/shell/format';
import { candidateApi } from '@/lib/api/candidate';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import {
  buildConsent,
  CONSENT_VERSION,
  initialView,
  nextFromWelcome,
  type CandidateView,
} from '@/lib/candidate/consent';
import { exchangeOnce, isCandidateTokenShape, stripTokenFromUrl } from '@/lib/candidate/token';

type FlowState =
  | { status: 'loading' }
  | { status: 'invalid'; reason: 'link' | 'session' }
  | { status: 'error'; code: ApiErrorCode }
  | { status: 'ready'; interview: CandidateInterview; view: CandidateView };

// Errores que significan "este link ya no sirve" (no tiene sentido reintentar con el mismo token).
const DEAD_LINK: readonly ApiErrorCode[] = [
  'unauthorized',
  'not_found',
  'bad_request',
  'forbidden',
];

function stripUrl() {
  stripTokenFromUrl(window.history, window.location);
}

/**
 * Área del candidato. Con token: lo canjea por la cookie hm_cs y lo borra de la URL. Sin token
 * (/i tras recargar): retoma la sesión con la cookie. Luego bienvenida -> consentimiento -> siguiente.
 */
export function CandidateFlow({ token }: { token?: string }) {
  const t = useTranslations('candidate');
  const [state, setState] = useState<FlowState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let request: Promise<CandidateInterview>;
    if (token !== undefined) {
      if (!isCandidateTokenShape(token)) {
        stripUrl();
        request = Promise.reject(new Error('bad token'));
      } else {
        request = exchangeOnce(token, (tk) => candidateApi.exchange(tk));
      }
    } else {
      request = candidateApi.current(controller.signal);
    }
    request
      .then((interview) => {
        if (controller.signal.aborted) return;
        stripUrl();
        setState({ status: 'ready', interview, view: initialView(interview) });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const code: ApiErrorCode = isApiError(error) ? error.code : 'bad_request';
        if (DEAD_LINK.includes(code)) {
          stripUrl();
          setState({ status: 'invalid', reason: token !== undefined ? 'link' : 'session' });
          return;
        }
        // Fallo de red o del servidor: el token sigue en la URL para poder reintentar.
        setState({ status: 'error', code });
      });
    return () => {
      controller.abort();
    };
  }, [token, attempt]);

  if (state.status === 'loading') {
    return (
      <div className="space-y-6" aria-busy="true">
        <p role="status" className="label-mono text-text-3">
          {t('loading')}
        </p>
        <Skeleton className="h-10 w-3/4" />
        <Skeleton className="h-40" />
        <Skeleton className="h-12 w-1/2" />
      </div>
    );
  }

  if (state.status === 'invalid') {
    return (
      <div className="space-y-5">
        <MonoLabel className="block text-fail">✗ {t('invalidLabel')}</MonoLabel>
        <h1 className="font-condensed text-3xl font-semibold sm:text-4xl">
          {state.reason === 'link' ? t('invalidTitle') : t('noSessionTitle')}
        </h1>
        <p className="text-text-2">
          {state.reason === 'link' ? t('invalidBody') : t('noSessionBody')}
        </p>
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <ErrorView
        code={state.code}
        onRetry={() => {
          setState({ status: 'loading' });
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  const { interview, view } = state;
  const closedKey =
    interview.status === 'COMPLETED' || interview.status === 'CANCELLED'
      ? interview.status
      : 'EXPIRED';
  const setView = (next: CandidateView, updated: CandidateInterview = interview) => {
    setState({ status: 'ready', interview: updated, view: next });
    requestAnimationFrame(() => document.getElementById('candidate-step-title')?.focus());
  };

  return (
    <Step id={view}>
      {view === 'welcome' ? (
        <Welcome
          interview={interview}
          onContinue={() => {
            setView(nextFromWelcome(interview));
          }}
        />
      ) : view === 'consent' ? (
        <Consent
          interview={interview}
          onBack={() => {
            setView('welcome');
          }}
          onAccepted={(updated) => {
            setView(initialView(updated), updated);
          }}
          onSessionLost={() => {
            setState({ status: 'invalid', reason: 'session' });
          }}
        />
      ) : view === 'ready' ? (
        <NextStep interview={interview} />
      ) : view === 'inProgress' ? (
        <Simple
          label={t('inProgressLabel')}
          title={t('inProgressTitle', { organization: interview.organizationName })}
          body={t('inProgressBody')}
        />
      ) : (
        <Simple
          label={t(`closed.${closedKey}.label`)}
          title={t(`closed.${closedKey}.title`)}
          body={t(`closed.${closedKey}.body`, { organization: interview.organizationName })}
        />
      )}
    </Step>
  );
}

/** Cambio de pantalla con un deslizamiento corto (se apaga con prefers-reduced-motion). */
function Step({ id, children }: { id: string; children: ReactNode }) {
  const reduce = useReducedMotion() ?? false;
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={id}
        initial={reduce ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, y: -8 }}
        transition={{ duration: reduce ? 0 : 0.25, ease: [0.22, 1, 0.36, 1] }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

function StepTitle({ children }: { children: ReactNode }) {
  return (
    <h1
      id="candidate-step-title"
      tabIndex={-1}
      className="text-balance font-condensed text-3xl font-semibold leading-tight focus:outline-none sm:text-5xl"
    >
      {children}
    </h1>
  );
}

function Welcome({
  interview,
  onContinue,
}: {
  interview: CandidateInterview;
  onContinue: () => void;
}) {
  const t = useTranslations('candidate.welcome');
  const dates = useDateFormat();
  const steps = [
    { id: 'behavioral', minutes: 15 },
    { id: 'challenge', minutes: interview.challengeMinutes },
    { id: 'review', minutes: null },
    { id: 'defense', minutes: 10 },
  ] as const;

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <MonoLabel className="block text-amber-text">01 // {interview.organizationName}</MonoLabel>
        <StepTitle>{t('title', { name: interview.candidateName })}</StepTitle>
        <p className="text-lg text-text-2">
          {t('lede', { organization: interview.organizationName, job: interview.jobTitle })}
        </p>
      </div>

      <HudFrame className="flex items-center gap-5 p-5">
        <span
          aria-hidden
          className="flex size-16 shrink-0 items-center justify-center border border-candidate font-condensed text-3xl font-semibold text-candidate"
        >
          {interview.behavioralPersona.name.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 space-y-1">
          <MonoLabel className="block">{t('interviewer')}</MonoLabel>
          <p className="font-condensed text-2xl font-medium">{interview.behavioralPersona.name}</p>
          <p className="text-sm text-text-2">{t('interviewerBody')}</p>
        </div>
      </HudFrame>

      <section aria-labelledby="steps-title" className="space-y-3">
        <h2 id="steps-title" className="label-mono text-text-3">
          {t('stepsTitle')}
        </h2>
        <ol className="divide-y divide-border border border-border bg-panel">
          {steps.map((step, index) => (
            <li key={step.id} className="flex gap-4 px-4 py-4">
              <span className="font-mono text-xs text-amber-text">
                {String(index + 1).padStart(2, '0')}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="flex flex-wrap items-baseline justify-between gap-2 font-medium">
                  {t(`steps.${step.id}.title`)}
                  {step.minutes ? (
                    <span className="font-mono text-xs text-text-3">
                      {t('minutes', { n: step.minutes })}
                    </span>
                  ) : null}
                </p>
                <p className="text-sm text-text-2">{t(`steps.${step.id}.body`)}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="text-sm text-text-3">{t('devices')}</p>
      </section>

      <div className="space-y-4 border-t border-border pt-6">
        <p className="font-mono text-xs text-text-3">
          {t('expires', { at: dates.dateTime(interview.linkExpiresAt) })}
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Button size="lg" onClick={onContinue} className="w-full sm:w-auto">
            {t('continue')} →
          </Button>
          <Link href="/privacy" className="text-sm text-text-2 underline hover:text-foreground">
            {t('privacy')}
          </Link>
        </div>
      </div>
    </div>
  );
}

function Consent({
  interview,
  onBack,
  onAccepted,
  onSessionLost,
}: {
  interview: CandidateInterview;
  onBack: () => void;
  onAccepted: (interview: CandidateInterview) => void;
  onSessionLost: () => void;
}) {
  const t = useTranslations('candidate.consent');
  const apiErrorText = useApiErrorText();
  const [checked, setChecked] = useState(false);
  const [missing, setMissing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiErrorCode | null>(null);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = buildConsent(checked);
    if (!body) {
      setMissing(true);
      document.getElementById('consent-accept')?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      onAccepted(await candidateApi.consent(body));
    } catch (e) {
      if (isApiError(e) && e.code === 'unauthorized') {
        onSessionLost();
        return;
      }
      setError(isApiError(e) ? e.code : 'internal');
      setSubmitting(false);
    }
  };

  const sections = ['what', 'why', 'howLong', 'rights'] as const;

  return (
    <form noValidate onSubmit={(e) => void onSubmit(e)} className="space-y-8">
      <div className="space-y-3">
        <MonoLabel className="block text-amber-text">02 // {t('label')}</MonoLabel>
        <StepTitle>{t('title')}</StepTitle>
        <p className="text-lg text-text-2">
          {t('lede', { organization: interview.organizationName })}
        </p>
      </div>

      <dl className="divide-y divide-border border border-border bg-panel">
        {sections.map((key, index) => (
          <div
            key={key}
            className="grid gap-2 px-5 py-4 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-6"
          >
            <dt className="label-mono text-text-3">
              <span aria-hidden className="text-amber-text">
                {String(index + 1).padStart(2, '0')}{' '}
              </span>
              {t(`${key}.title`)}
            </dt>
            <dd className="space-y-2 text-sm leading-6 text-text-2">
              {t(`${key}.body`, { organization: interview.organizationName })}
            </dd>
          </div>
        ))}
      </dl>

      <p className="text-sm text-text-2">
        {t('moreInfo')}{' '}
        <Link href="/privacy" className="text-candidate underline">
          {t('privacyLink')}
        </Link>
      </p>

      <div className="space-y-5 border-t border-border pt-6">
        <Checkbox
          id="consent-accept"
          checked={checked}
          disabled={submitting}
          error={missing && !checked ? t('required') : undefined}
          onChange={(event) => {
            setChecked(event.target.checked);
            if (event.target.checked) setMissing(false);
          }}
          label={t('checkbox', { organization: interview.organizationName })}
          detail={t('version', { version: CONSENT_VERSION })}
        />
        {error ? <Notice tone="fail">{apiErrorText(error)}</Notice> : null}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Button variant="ghost" onClick={onBack} disabled={submitting}>
            ← {t('back')}
          </Button>
          <Button type="submit" size="lg" loading={submitting} className="w-full sm:w-auto">
            {submitting ? t('submitting') : t('submit')}
          </Button>
        </div>
      </div>
    </form>
  );
}

function NextStep({ interview }: { interview: CandidateInterview }) {
  const t = useTranslations('candidate.next');
  const checklist = ['quiet', 'mic', 'time', 'mobile'] as const;
  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <MonoLabel className="block text-pass">✓ {t('consented')}</MonoLabel>
        <StepTitle>{t('title')}</StepTitle>
        <p className="text-lg text-text-2">
          {t('lede', { persona: interview.behavioralPersona.name })}
        </p>
      </div>

      <HudFrame className="space-y-5 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <MonoLabel>{t('checklistTitle')}</MonoLabel>
          <StatusChip tone="amber" label={t('soon')} />
        </div>
        <ul className="space-y-3">
          {checklist.map((item) => (
            <li key={item} className="flex gap-3 text-sm">
              <span aria-hidden className="font-mono text-amber">
                □
              </span>
              <span className="text-text-2">{t(`checklist.${item}`)}</span>
            </li>
          ))}
        </ul>
        <p className="border-t border-border pt-4 text-sm text-text-3">{t('roomSoon')}</p>
      </HudFrame>
      <p className="text-sm text-text-3">{t('comeBack')}</p>
    </div>
  );
}

function Simple({ label, title, body }: { label: string; title: string; body: string }) {
  return (
    <div className="space-y-4">
      <MonoLabel className="block text-amber-text">{label}</MonoLabel>
      <StepTitle>{title}</StepTitle>
      <p className="text-text-2">{body}</p>
    </div>
  );
}

function ErrorView({ code, onRetry }: { code: ApiErrorCode; onRetry: () => void }) {
  const t = useTranslations('candidate');
  const apiErrorText = useApiErrorText();
  return (
    <div className="space-y-4">
      <Notice tone="fail">{apiErrorText(code)}</Notice>
      <Button variant="outline" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  );
}
