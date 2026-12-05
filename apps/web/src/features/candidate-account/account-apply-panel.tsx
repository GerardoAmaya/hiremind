'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { APPLICATION_MOTIVATION_MAX, type CandidateSession, type Locale } from '@hiremind/shared';
import {
  Button,
  Checkbox,
  Icon,
  Notice,
  ProfileAvatar,
  SegmentedControl,
  TextArea,
} from '@hiremind/ui';
import { candidateAccountApi } from '@/lib/api/candidate-account';
import { isApiError } from '@/lib/api/errors';
import { careersPath } from '@/lib/careers/paths';
import { getTurnstileToken } from '@/lib/demo/turnstile';
import { CV_SLOTS, applyCvPlan } from '@/lib/candidate/cv-slots';
import { initialsOf, signInHref } from '@/lib/candidate/paths';

export interface AccountApplyPanelProps {
  readonly session: CandidateSession;
  readonly slug: string;
  readonly jobId: string;
  readonly jobTitle: string;
  readonly orgName: string;
  /** Idioma de la vacante: decide qué CV sale por defecto (y el otro si falta). */
  readonly jobLanguage: Locale;
  readonly consentVersion: string;
  readonly turnstileSiteKey?: string | undefined;
  readonly onGuest: () => void;
}

type Failure = 'captcha' | 'rate' | 'gone' | 'invalid' | 'session' | 'network';
type Phase = 'form' | 'sending' | 'sent' | 'already';

function failureOf(error: unknown): Failure {
  if (!isApiError(error)) return 'network';
  if (error.code === 'captcha_failed') return 'captcha';
  if (error.status === 401) return 'session';
  if (error.status === 404) return 'gone';
  if (error.status === 429) return 'rate';
  if (error.status === 400) return 'invalid';
  return 'network';
}

/**
 * "Aplicar con mi perfil": la aplicación sale con el nombre, el correo verificado y el CV de la
 * cuenta del idioma de la vacante (si falta, el otro, con un aviso claro; con los dos, la persona
 * puede elegir). Igual que como invitado: casilla de consentimiento para esta empresa, motivación opcional,
 * Turnstile y límites; sin correo de confirmación (el correo de la cuenta ya está verificado).
 */
export function AccountApplyPanel({
  session,
  slug,
  jobId,
  jobTitle,
  orgName,
  jobLanguage,
  consentVersion,
  turnstileSiteKey,
  onGuest,
}: AccountApplyPanelProps) {
  const t = useTranslations('candidateAccount.apply');
  const tcv = useTranslations('candidateAccount.cv');
  const ta = useTranslations('careers.apply');
  const locale = useLocale() as Locale;
  const uid = useId();
  const { account } = session;
  const [motivation, setMotivation] = useState('');
  const [consent, setConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [phase, setPhase] = useState<Phase>('form');
  // CV elegido a mano (solo cuenta con los dos); null = el del idioma de la vacante.
  const [picked, setPicked] = useState<Locale | null>(null);
  const [sentCv, setSentCv] = useState<Locale | null>(null);
  const plan = applyCvPlan(account.cvLanguages, jobLanguage, picked);
  // Una API anterior no manda cvLanguages: con CV, la API elige y aquí no se dice cuál.
  const canApply = plan.kind !== 'none' || account.hasCv;
  const captchaRef = useRef<HTMLDivElement>(null);
  const focusOnMount = (node: HTMLHeadingElement | null) => {
    node?.focus();
  };
  // Volver a esta vacante después de subir el CV o de entrar otra vez.
  const jobPath = careersPath(slug, jobId);
  const profileHref = `/candidate/profile?${new URLSearchParams({ returnTo: jobPath }).toString()}`;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFailure(null);
    if (!consent) {
      setConsentError(ta('errors.consent'));
      document.getElementById(`${uid}-consent`)?.focus();
      return;
    }
    setPhase('sending');
    let turnstileToken: string | undefined;
    if (turnstileSiteKey && captchaRef.current) {
      turnstileToken = await getTurnstileToken(turnstileSiteKey, captchaRef.current).catch(
        () => undefined,
      );
    }
    try {
      const applied = await candidateAccountApi.apply(slug, jobId, {
        consentVersion,
        motivation,
        locale,
        turnstileToken,
        // Solo si la persona eligió uno: si no, la API aplica la misma regla con los CV al día
        // (la sesión puede estar vieja si el CV cambió en otra pestaña).
        cvLanguage: plan.kind === 'choice' && picked !== null ? plan.language : undefined,
      });
      setSentCv(applied.cvLanguage ?? null);
      setPhase('sent');
    } catch (error) {
      if (isApiError(error) && error.status === 409) {
        setPhase('already');
        return;
      }
      setFailure(failureOf(error));
      setPhase('form');
    }
  };

  if (phase === 'sent' || phase === 'already') {
    return (
      <Frame>
        <div className="hm-rise-in space-y-5 px-6 py-8">
          <span className="inline-flex size-12 items-center justify-center border border-candidate/60 text-candidate">
            <Icon name={phase === 'sent' ? 'check' : 'inbox'} size={24} />
          </span>
          <h2
            ref={focusOnMount}
            tabIndex={-1}
            className="font-condensed text-3xl font-medium focus:outline-none"
          >
            {phase === 'sent' ? t('sentTitle') : t('alreadyTitle')}
          </h2>
          <p className="text-text-2">
            {phase === 'sent'
              ? t.rich('sentBody', {
                  title: jobTitle,
                  org: orgName,
                  strong: (chunks) => (
                    <strong className="font-medium text-foreground">{chunks}</strong>
                  ),
                })
              : t('alreadyBody')}
          </p>
          {phase === 'sent' && sentCv !== null ? (
            <p className="flex items-center gap-2 text-sm text-text-2">
              <Icon name="file" className="text-candidate" />
              {t('sentCv', { slot: tcv('slotName', { language: sentCv }) })}
            </p>
          ) : null}
          <Link
            href="/candidate/applications"
            className="inline-flex h-10 items-center gap-2 border border-candidate/60 px-4 text-sm text-candidate hover:bg-candidate/10"
          >
            <Icon name="inbox" />
            {t('toApplications')}
          </Link>
        </div>
      </Frame>
    );
  }

  const sending = phase === 'sending';

  return (
    <Frame>
      <form
        noValidate
        onSubmit={(event) => void onSubmit(event)}
        aria-labelledby={`${uid}-title`}
        className="space-y-6 px-6 py-7"
        data-testid="account-apply"
      >
        <header className="space-y-1">
          <h2 id={`${uid}-title`} className="font-condensed text-2xl font-medium">
            {t('title')}
          </h2>
          <p className="text-sm text-text-3">{jobTitle}</p>
        </header>

        <section aria-label={t('asYou')} className="border border-border bg-inset">
          <div className="flex items-center gap-3 px-4 py-3">
            {/* La foto es solo para la persona: la empresa recibe nombre, correo y CV, nunca la foto. */}
            <ProfileAvatar
              initials={initialsOf(account.name)}
              src={account.photoUrl}
              size="sm"
              framed={false}
              className="bg-candidate/15"
            />
            <div className="min-w-0">
              <p className="truncate font-medium">{account.name}</p>
              <p className="truncate font-mono text-xs text-text-3">{account.email}</p>
            </div>
          </div>
          <div className="space-y-2.5 border-t border-border px-4 py-3 text-sm">
            {plan.kind === 'choice' ? (
              <>
                <SegmentedControl
                  name={`${uid}-cv`}
                  legend={t('cvPick')}
                  size="sm"
                  value={plan.language}
                  disabled={sending}
                  onChange={(value: Locale) => {
                    setPicked(value);
                  }}
                  options={CV_SLOTS.map((language) => ({
                    value: language,
                    label: tcv('languageName', { language }),
                  }))}
                />
                <p className="text-xs text-text-3">{t('cvChoiceHint', { job: jobLanguage })}</p>
              </>
            ) : (
              <p className="flex items-start gap-2" data-testid="account-apply-cv">
                {plan.kind === 'match' ? (
                  <>
                    <Icon name="file" className="mt-0.5 text-candidate" />
                    <span className="text-text-2">
                      {t('cvSends', { slot: tcv('slotName', { language: plan.language }) })}
                    </span>
                  </>
                ) : plan.kind === 'fallback' ? (
                  <>
                    <Icon name="warning" className="mt-0.5 text-amber-text" />
                    <span className="text-text-2">
                      {t('cvFallback', { job: jobLanguage, cv: plan.language })}
                    </span>
                  </>
                ) : account.hasCv ? (
                  <>
                    <Icon name="file" className="mt-0.5 text-candidate" />
                    <span className="text-text-2">{t('cvReady')}</span>
                  </>
                ) : (
                  <>
                    <Icon name="warning" className="mt-0.5 text-amber-text" />
                    <span className="text-text-2">{t('cvMissing')}</span>
                  </>
                )}
              </p>
            )}
            <Link
              href={profileHref}
              className="inline-flex text-candidate underline-offset-4 hover:underline"
            >
              {plan.kind === 'fallback'
                ? t('addCvIn', { job: jobLanguage })
                : canApply
                  ? t('editProfile')
                  : t('uploadCv')}
            </Link>
          </div>
        </section>

        <TextArea
          id={`${uid}-motivation`}
          label={ta('motivation')}
          rows={4}
          value={motivation}
          maxLength={APPLICATION_MOTIVATION_MAX}
          disabled={sending}
          aside={
            <span className="font-mono text-xs tabular-nums text-text-3">
              {motivation.length}/{APPLICATION_MOTIVATION_MAX}
            </span>
          }
          onChange={(event) => {
            setMotivation(event.target.value);
          }}
        />

        <Checkbox
          id={`${uid}-consent`}
          checked={consent}
          disabled={sending}
          onChange={(event) => {
            setConsent(event.target.checked);
            if (event.target.checked) setConsentError(undefined);
          }}
          label={ta('consent', { org: orgName })}
          detail={
            <>
              {ta('consentDetail')}{' '}
              <Link href="/privacy" className="text-candidate underline underline-offset-4">
                {ta('consentLink')}
              </Link>
            </>
          }
          error={consentError}
        />

        {failure ? (
          <Notice tone="fail" role="alert">
            {t(`failures.${failure}`)}
            {failure === 'session' ? (
              <>
                {' '}
                <Link
                  href={signInHref(jobPath)}
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  {t('signInAgain')}
                </Link>
              </>
            ) : null}
          </Notice>
        ) : null}

        <div ref={captchaRef} className="empty:hidden" />

        <Button type="submit" className="w-full" loading={sending} disabled={!canApply}>
          <Icon name="send" />
          {sending ? ta('sending') : t('submit')}
        </Button>
        <p className="text-xs text-text-3">
          {t('noConfirm')}{' '}
          <button
            type="button"
            onClick={onGuest}
            className="text-text-2 underline underline-offset-4 hover:text-foreground"
          >
            {t('guest')}
          </button>
        </p>
      </form>
    </Frame>
  );
}

function Frame({ children }: { readonly children: ReactNode }) {
  return (
    <div className="relative border border-candidate/45 bg-panel">
      <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-candidate" />
      {children}
    </div>
  );
}
