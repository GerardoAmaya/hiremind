'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import {
  lazy,
  Suspense,
  useId,
  useRef,
  useState,
  type FormEvent,
  type SyntheticEvent,
} from 'react';
// Solo constantes sin zod y tipos: la validación (zod) y la subida se cargan al enviar.
import { APPLICATION_LINKS_MAX, APPLICATION_MOTIVATION_MAX, type Locale } from '@hiremind/shared';
import {
  Button,
  Checkbox,
  FileDrop,
  Icon,
  Notice,
  SegmentedMeter,
  Skeleton,
  TextArea,
  TextField,
} from '@hiremind/ui';
import { signInHref } from '@/lib/candidate/paths';
import { useCandidateSession } from '@/lib/candidate/session';
import { careersPath } from '@/lib/careers/paths';
import { formatBytes, validateCvFile, type CvFileError, CV_MAX_MB } from '@/lib/hiring/cv-file';
import { getTurnstileToken } from '@/lib/demo/turnstile';
import { sendCareersEvent } from '@/lib/careers/beacon';
import type { ApplyOutcome } from '@/lib/careers/upload';

// "Aplicar con mi perfil" solo existe con sesión de candidato: su código (cliente de la API y
// zod) se descarga recién cuando hace falta, no en cada visita anónima a la ficha.
const AccountApplyPanel = lazy(() =>
  import('@/features/candidate-account/account-apply-panel').then((module) => ({
    default: module.AccountApplyPanel,
  })),
);

export interface ApplyPanelProps {
  readonly slug: string;
  readonly jobId: string;
  readonly jobTitle: string;
  readonly orgName: string;
  /** Idioma de la vacante (elige el CV de "Aplicar con mi perfil"); por defecto el de la página. */
  readonly jobLanguage?: Locale | undefined;
  readonly consentVersion: string;
  readonly turnstileSiteKey?: string | undefined;
  /** El servidor vio la pista de sesión de candidato (hm_cah): vale la pena consultar /me. */
  readonly accountHint?: boolean;
}

/**
 * Panel de aplicación: con sesión de candidato, "Aplicar con mi perfil" (y la opción de aplicar sin
 * cuenta); sin sesión, el formulario de invitado de siempre con un acceso a "Entrar". La cuenta es
 * opcional: el flujo de invitado no cambia.
 */
export function ApplyPanel(props: ApplyPanelProps) {
  // Métrica "empezó a aplicar": la primera vez que se enfoca o toca un control del panel (una vez
  // por pestaña; sin datos del formulario, ver lib/careers/beacon.ts).
  const started = useRef(false);
  const onFirstInteraction = (event: SyntheticEvent) => {
    if (started.current) return;
    const target = event.target;
    if (
      !(target instanceof HTMLInputElement) &&
      !(target instanceof HTMLTextAreaElement) &&
      !(target instanceof HTMLButtonElement)
    ) {
      return;
    }
    started.current = true;
    sendCareersEvent(props.slug, { type: 'apply_start', jobId: props.jobId });
  };
  return (
    <div onFocusCapture={onFirstInteraction} onPointerDownCapture={onFirstInteraction}>
      <ApplyPanelBody {...props} />
    </div>
  );
}

function ApplyPanelBody({ accountHint = false, jobLanguage, ...props }: ApplyPanelProps) {
  const session = useCandidateSession(accountHint);
  const locale = useLocale() as Locale;
  const [mode, setMode] = useState<'account' | 'guest'>('account');

  if (session.status === 'loading') return <PanelSkeleton />;
  if (session.status === 'signed-in' && mode === 'account') {
    return (
      <Suspense fallback={<PanelSkeleton />}>
        <AccountApplyPanel
          session={session.session}
          {...props}
          jobLanguage={jobLanguage ?? locale}
          onGuest={() => {
            setMode('guest');
          }}
        />
      </Suspense>
    );
  }
  return (
    <GuestApplyPanel
      {...props}
      {...(session.status === 'signed-in'
        ? {
            onUseAccount: () => {
              setMode('account');
            },
          }
        : {})}
    />
  );
}

function PanelSkeleton() {
  return (
    <div className="relative border border-candidate/45 bg-panel" aria-busy>
      <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-candidate" />
      <div className="space-y-5 px-6 py-7">
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    </div>
  );
}

interface GuestApplyPanelProps extends ApplyPanelProps {
  /** Con sesión de candidato: volver a "Aplicar con mi perfil". */
  readonly onUseAccount?: () => void;
}

type FieldErrors = Partial<
  Record<'name' | 'email' | 'links' | 'motivation' | 'consent' | 'cv', string>
>;
type Phase =
  { kind: 'form' } | { kind: 'sending'; progress: number } | { kind: 'sent'; email: string };

/**
 * Formulario de aplicación en el panel lateral (cian: el color del candidato). Valida en línea con
 * el mismo esquema que la API, revisa el PDF por firma antes de subirlo, muestra el avance real
 * de la subida y termina en "revisa tu correo". Turnstile corre solo al enviar y solo pide
 * interacción si hace falta.
 */
function GuestApplyPanel({
  slug,
  jobId,
  jobTitle,
  orgName,
  consentVersion,
  turnstileSiteKey,
  onUseAccount,
}: GuestApplyPanelProps) {
  const tc = useTranslations('candidateAccount.apply');
  const t = useTranslations('careers.apply');
  const locale = useLocale() as Locale;
  const uid = useId();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [links, setLinks] = useState('');
  const [motivation, setMotivation] = useState('');
  const [consent, setConsent] = useState(false);
  const [cv, setCv] = useState<File | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<Exclude<ApplyOutcome, { ok: true }>['reason'] | null>(
    null,
  );
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const captchaRef = useRef<HTMLDivElement>(null);
  // El título de "revisa tu correo" recibe el foco al aparecer (teclado y lectores de pantalla).
  const focusOnMount = (node: HTMLHeadingElement | null) => {
    node?.focus();
  };

  const cvError = (code: CvFileError) => t(`cvErrors.${code}`, { max: CV_MAX_MB });

  const onFile = async (file: File | null) => {
    setFailure(null);
    if (file === null) {
      setCv(null);
      return;
    }
    const problem = await validateCvFile(file);
    setErrors((prev) => ({ ...prev, cv: problem ? cvError(problem) : undefined }));
    setCv(problem ? null : file);
  };

  /**
   * Mismas reglas que la API (applicationFormSchema): un error se ve antes de enviar. El esquema
   * se carga con import dinámico al enviar (zod fuera de la carga inicial de la ficha).
   */
  const validate = async (): Promise<FieldErrors> => {
    const { applicationFieldErrors } = await import('@/lib/careers/apply-validation');
    const invalid = applicationFieldErrors({
      name,
      email,
      links,
      motivation,
      consent,
      consentVersion,
      locale,
    });
    const next: FieldErrors = {};
    for (const key of invalid) {
      next[key] =
        key === 'consent'
          ? t('errors.consent')
          : t(`errors.${key}`, { max: APPLICATION_LINKS_MAX });
    }
    if (cv === null) next.cv = errors.cv ?? t('cvErrors.missing');
    return next;
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFailure(null);
    const found = await validate();
    setErrors(found);
    const firstInvalid = (['name', 'email', 'cv', 'links', 'motivation', 'consent'] as const).find(
      (key) => found[key],
    );
    if (firstInvalid || cv === null) {
      if (firstInvalid) document.getElementById(`${uid}-${firstInvalid}`)?.focus();
      return;
    }
    setPhase({ kind: 'sending', progress: 0 });
    let turnstileToken: string | undefined;
    if (turnstileSiteKey && captchaRef.current) {
      turnstileToken = await getTurnstileToken(turnstileSiteKey, captchaRef.current).catch(
        () => undefined,
      );
    }
    const { uploadApplication } = await import('@/lib/careers/upload');
    const outcome = await uploadApplication(
      slug,
      jobId,
      { name, email, links, motivation, consentVersion, locale, turnstileToken, cv },
      (progress) => {
        setPhase({ kind: 'sending', progress });
      },
    );
    if (outcome.ok) {
      setPhase({ kind: 'sent', email: email.trim().toLowerCase() });
      return;
    }
    setFailure(outcome.reason);
    setPhase({ kind: 'form' });
  };

  const sending = phase.kind === 'sending';

  return (
    <div className="relative border border-candidate/45 bg-panel">
      <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-candidate" />
      {/* "Enviado" sube y aparece con una animación CSS (sin librería de animación en la ficha). */}
      {phase.kind === 'sent' ? (
        <div key="sent" className="hm-rise-in space-y-5 px-6 py-8">
          <span className="inline-flex size-12 items-center justify-center border border-candidate/60 text-candidate">
            <Icon name="mailCheck" size={24} />
          </span>
          <h2
            ref={focusOnMount}
            tabIndex={-1}
            className="font-condensed text-3xl font-medium focus:outline-none"
          >
            {t('sentTitle')}
          </h2>
          <p className="text-text-2">
            {t.rich('sentBody', {
              email: phase.email,
              strong: (chunks) => <strong className="font-medium text-foreground">{chunks}</strong>,
            })}
          </p>
          <ol className="space-y-2 border-l border-candidate/40 pl-4 text-sm text-text-2">
            <li>{t('sentStep1')}</li>
            <li>{t('sentStep2')}</li>
          </ol>
          <p className="text-sm text-text-3">{t('sentSpam')}</p>
          <Button
            variant="ghost"
            size="sm"
            className="-ml-3"
            onClick={() => {
              setPhase({ kind: 'form' });
            }}
          >
            {t('sentRetry')}
          </Button>
        </div>
      ) : (
        // El formulario se pinta en el servidor (la CSP no admite atributos style).
        <form
          key="form"
          noValidate
          onSubmit={(event) => void onSubmit(event)}
          aria-labelledby={`${uid}-title`}
          className="space-y-7 px-6 py-7"
        >
          <header className="space-y-1">
            <h2 id={`${uid}-title`} className="font-condensed text-2xl font-medium">
              {t('title')}
            </h2>
            <p className="text-sm text-text-3">{t('subtitle', { title: jobTitle })}</p>
          </header>

          {/* La cuenta es opcional: un acceso discreto, el formulario de invitado sigue igual. */}
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 border-l-2 border-candidate/50 pl-3 text-sm text-text-2">
            {onUseAccount ? (
              <button
                type="button"
                onClick={onUseAccount}
                className="text-candidate underline-offset-4 hover:underline"
              >
                {tc('useAccount')}
              </button>
            ) : (
              <>
                {tc('haveAccount')}
                <Link
                  href={signInHref(careersPath(slug, jobId))}
                  className="text-candidate underline-offset-4 hover:underline"
                >
                  {tc('signInToApply')}
                </Link>
              </>
            )}
          </p>

          <fieldset className="space-y-4" disabled={sending}>
            <legend className="mb-3 text-sm font-medium text-candidate">{t('sectionYou')}</legend>
            <TextField
              id={`${uid}-name`}
              label={t('name')}
              autoComplete="name"
              value={name}
              maxLength={120}
              onChange={(event) => {
                setName(event.target.value);
              }}
              {...(errors.name ? { error: errors.name } : {})}
            />
            <TextField
              id={`${uid}-email`}
              type="email"
              label={t('email')}
              autoComplete="email"
              inputMode="email"
              value={email}
              maxLength={254}
              hint={t('emailHint')}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
              {...(errors.email ? { error: errors.email } : {})}
            />
          </fieldset>

          <fieldset className="space-y-3" disabled={sending}>
            <legend className="mb-3 text-sm font-medium text-candidate">{t('sectionCv')}</legend>
            <FileDrop
              id={`${uid}-cv`}
              label={t('cv')}
              accept="application/pdf,.pdf"
              prompt={
                <span className="flex flex-col items-center gap-2">
                  <Icon name="upload" size={20} className="text-text-3" />
                  <span>{t('cvPrompt')}</span>
                </span>
              }
              hint={t('cvHint', { max: CV_MAX_MB })}
              error={errors.cv}
              file={cv ? { name: cv.name, sizeLabel: formatBytes(cv.size, locale) } : null}
              onFile={(file) => void onFile(file)}
            />
            {sending ? (
              <div className="space-y-1.5">
                <SegmentedMeter
                  value={phase.progress}
                  tone="candidate"
                  label={t('uploading')}
                  segments={24}
                />
                <p className="font-mono text-xs tabular-nums text-text-3" aria-hidden>
                  {t('uploadingPercent', { percent: Math.round(phase.progress * 100) })}
                </p>
              </div>
            ) : null}
          </fieldset>

          <fieldset className="space-y-4" disabled={sending}>
            <legend className="mb-3 text-sm font-medium text-candidate">{t('sectionMore')}</legend>
            <TextArea
              id={`${uid}-links`}
              label={t('links')}
              rows={3}
              value={links}
              hint={t('linksHint', { max: APPLICATION_LINKS_MAX })}
              placeholder="https://github.com/…"
              onChange={(event) => {
                setLinks(event.target.value);
              }}
              error={errors.links}
            />
            <TextArea
              id={`${uid}-motivation`}
              label={t('motivation')}
              rows={4}
              value={motivation}
              maxLength={APPLICATION_MOTIVATION_MAX}
              aside={
                <span className="font-mono text-xs tabular-nums text-text-3">
                  {motivation.length}/{APPLICATION_MOTIVATION_MAX}
                </span>
              }
              onChange={(event) => {
                setMotivation(event.target.value);
              }}
              error={errors.motivation}
            />
          </fieldset>

          <Checkbox
            id={`${uid}-consent`}
            checked={consent}
            disabled={sending}
            onChange={(event) => {
              setConsent(event.target.checked);
            }}
            label={t('consent', { org: orgName })}
            detail={
              <>
                {t('consentDetail')}{' '}
                <Link href="/privacy" className="text-candidate underline underline-offset-4">
                  {t('consentLink')}
                </Link>
              </>
            }
            error={errors.consent}
          />

          {failure ? (
            <Notice tone="fail" role="alert">
              {t(`failures.${failure}`)}
            </Notice>
          ) : null}

          <div ref={captchaRef} className="empty:hidden" />

          {/* Mismo acento que los "Aplicar" que traen aquí (marca de la empresa, ámbar sin marca):
              el flujo no salta de color al llegar al formulario. */}
          <Button type="submit" variant="brand" className="w-full" loading={sending}>
            <Icon name="send" />
            {sending ? t('sending') : t('submit')}
          </Button>
          <p className="text-xs text-text-3">{t('footnote')}</p>
        </form>
      )}
    </div>
  );
}
