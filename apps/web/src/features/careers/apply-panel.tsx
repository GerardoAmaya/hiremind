'use client';

import Link from 'next/link';
import { motion, useReducedMotion } from 'motion/react';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  APPLICATION_LINKS_MAX,
  APPLICATION_MOTIVATION_MAX,
  applicationFormSchema,
  type Locale,
} from '@hiremind/shared';
import {
  Button,
  Checkbox,
  FileDrop,
  Icon,
  Notice,
  SegmentedMeter,
  TextArea,
  TextField,
} from '@hiremind/ui';
import { formatBytes, validateCvFile, type CvFileError, CV_MAX_MB } from '@/lib/hiring/cv-file';
import { getTurnstileToken } from '@/lib/demo/turnstile';
import { uploadApplication, type ApplyOutcome } from '@/lib/careers/upload';

export interface ApplyPanelProps {
  readonly slug: string;
  readonly jobId: string;
  readonly jobTitle: string;
  readonly orgName: string;
  readonly consentVersion: string;
  readonly turnstileSiteKey?: string | undefined;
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
export function ApplyPanel({
  slug,
  jobId,
  jobTitle,
  orgName,
  consentVersion,
  turnstileSiteKey,
}: ApplyPanelProps) {
  const t = useTranslations('careers.apply');
  const locale = useLocale() as Locale;
  const reduce = useReducedMotion();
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

  /** Mismas reglas que la API (applicationFormSchema): un error se ve antes de enviar. */
  const validate = (): FieldErrors => {
    const result = applicationFormSchema.safeParse({
      name,
      email,
      links,
      motivation,
      consent: consent ? 'true' : 'false',
      consentVersion,
      locale,
    });
    const next: FieldErrors = {};
    if (!result.success) {
      for (const issue of result.error.issues) {
        const key = issue.path[0];
        if (key === 'name' || key === 'email' || key === 'links' || key === 'motivation') {
          next[key] ??= t(`errors.${key}`, { max: APPLICATION_LINKS_MAX });
        }
        if (key === 'consent') next.consent = t('errors.consent');
      }
    }
    if (cv === null) next.cv = errors.cv ?? t('cvErrors.missing');
    return next;
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFailure(null);
    const found = validate();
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
  const transition = reduce
    ? { duration: 0 }
    : { duration: 0.28, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <div className="relative border border-candidate/45 bg-panel">
      <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-candidate" />
      {/* "Enviado" solo existe en el cliente: motion (con atributos style) nunca llega al HTML SSR. */}
      {phase.kind === 'sent' ? (
        <motion.div
          key="sent"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={transition}
          className="space-y-5 px-6 py-8"
        >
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
        </motion.div>
      ) : (
        // Formulario sin motion: se pinta en el servidor y la CSP no admite atributos style.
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

          <Button type="submit" className="w-full" loading={sending}>
            <Icon name="send" />
            {sending ? t('sending') : t('submit')}
          </Button>
          <p className="text-xs text-text-3">{t('footnote')}</p>
        </form>
      )}
    </div>
  );
}
