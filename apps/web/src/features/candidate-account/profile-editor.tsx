'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  CANDIDATE_HEADLINE_MAX,
  CANDIDATE_LANGUAGES_MAX,
  CANDIDATE_LINKS_MAX,
  CANDIDATE_LOCATION_MAX,
  CANDIDATE_NAME_MAX,
  CANDIDATE_SUMMARY_MAX,
  type CandidateAccountProfile,
  type CandidateProfileProposal,
  type Locale,
} from '@hiremind/shared';
import {
  Button,
  ConfirmDialog,
  Icon,
  Notice,
  SegmentedControl,
  Skeleton,
  TextArea,
  TextField,
  TokenInput,
  cn,
} from '@hiremind/ui';
import { candidateAccountApi } from '@/lib/api/candidate-account';
import {
  PROFILE_FIELDS,
  applyProposal,
  formFromProfile,
  normalizeLink,
  sameProfile,
  validateProfileForm,
  type ProfileErrors,
  type ProfileField,
  type ProfileFormState,
  type ProposalValue,
} from '@/lib/candidate/profile-form';
import { sessionAccountOf } from '@/lib/candidate/cv-slots';
import { setCandidateSession } from '@/lib/candidate/session';
import { CvCard } from './cv-card';
import { CvImport } from './cv-import';
import { ImportReview } from './import-review';
import { LanguageList } from './language-list';
import { PhotoCard } from './photo-card';
import { PrivacyPanel } from './privacy-panel';
import { useUnsavedGuard } from './use-unsaved-guard';

type Load = { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready' };
type Review = { proposal: CandidateProfileProposal; file: File } | null;
type Banner = { tone: 'pass' | 'fail' | 'info'; text: string } | null;

/**
 * "Mi perfil": la foto (solo para la persona), importar desde CV (propuesta revisable), el CV guardado, el formulario validado con
 * el mismo esquema que la API y la privacidad. Nada se guarda sin el clic en "Guardar perfil", y
 * salir con cambios sin guardar pide confirmación. `returnTo` (ya saneado): la vacante desde la
 * que llegó, para volver tras subir el CV.
 */
export function ProfileEditor({ returnTo = null }: { readonly returnTo?: string | null }) {
  const t = useTranslations('candidateAccount.profile');
  const ti = useTranslations('candidateAccount.importer');
  const tcv = useTranslations('candidateAccount.cv');
  const uid = useId();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [profile, setProfile] = useState<CandidateAccountProfile | null>(null);
  const [form, setForm] = useState<ProfileFormState | null>(null);
  const [saved, setSaved] = useState<ProfileFormState | null>(null);
  // Pasó una propuesta al formulario en esta visita: el recuadro de importar lo confirma.
  const [imported, setImported] = useState(false);
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<Banner>(null);
  const [review, setReview] = useState<Review>(null);
  // Tras "Descartar propuesta" el foco vuelve al botón de importar (CvImport se monta de nuevo).
  const [discarded, setDiscarded] = useState(false);
  const bannerRef = useRef<HTMLDivElement>(null);
  const dirty = form !== null && saved !== null && !sameProfile(form, saved);
  // Una foto elegida (vista previa) sin guardar también cuenta como cambio sin guardar.
  const [photoPending, setPhotoPending] = useState(false);
  const guard = useUnsavedGuard(dirty || photoPending);

  useEffect(() => {
    const controller = new AbortController();
    candidateAccountApi
      .profile(controller.signal)
      .then((value) => {
        setProfile(value);
        setForm(formFromProfile(value));
        setSaved(formFromProfile(value));
        setLoad({ kind: 'ready' });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setLoad({ kind: 'failed' });
      });
    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (banner) bannerRef.current?.focus();
  }, [banner]);

  if (load.kind === 'failed') {
    return <Notice tone="fail">{t('loadFailed')}</Notice>;
  }
  if (load.kind === 'loading' || profile === null || form === null || saved === null) {
    return (
      <div className="space-y-6" aria-busy>
        <span className="sr-only">{t('loading')}</span>
        <Skeleton className="h-12 w-1/2" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const set = <K extends keyof ProfileFormState>(key: K, value: ProfileFormState[K]) => {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
    if (key in errors) setErrors((prev) => ({ ...prev, [key]: undefined }));
  };
  const errorText = (field: ProfileField): string | undefined =>
    errors[field]
      ? t(`errors.${field}`, {
          max: field === 'links' ? CANDIDATE_LINKS_MAX : CANDIDATE_LANGUAGES_MAX,
        })
      : undefined;

  // TextField no admite error={undefined} (exactOptionalPropertyTypes): se pasa solo si existe.
  const fieldError = (field: ProfileField): { error?: string } => {
    const text = errorText(field);
    return text ? { error: text } : {};
  };

  const onProfileChange = (next: CandidateAccountProfile) => {
    setProfile(next);
    setCandidateSession({ account: sessionAccountOf(next) });
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBanner(null);
    const result = validateProfileForm(form);
    if (!result.ok) {
      setErrors(result.errors);
      const first = PROFILE_FIELDS.find((field) => result.errors[field]);
      if (first) document.getElementById(`${uid}-${first}`)?.focus();
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const next = await candidateAccountApi.updateProfile(result.input);
      onProfileChange(next);
      setForm(formFromProfile(next));
      setSaved(formFromProfile(next));
      setBanner({ tone: 'pass', text: t('saved') });
    } catch {
      setBanner({ tone: 'fail', text: t('saveFailed') });
    } finally {
      setSaving(false);
    }
  };

  const onApplyProposal = async (
    drafts: Partial<Record<ProfileField, ProposalValue>>,
    selected: ReadonlySet<ProfileField>,
    cvLanguage: Locale | null,
  ) => {
    const file = review?.file;
    const { form: next, applied } = applyProposal(form, drafts, selected);
    setForm(next);
    setReview(null);
    setImported(true);
    let cvFailed = false;
    if (cvLanguage !== null && file) {
      try {
        onProfileChange(await candidateAccountApi.replaceCv(cvLanguage, file));
      } catch {
        cvFailed = true;
      }
    }
    const slot = cvLanguage === null ? '' : tcv('slotName', { language: cvLanguage });
    setBanner({
      tone: cvFailed ? 'fail' : 'info',
      text: cvFailed
        ? ti('appliedCvFailed', { n: applied })
        : cvLanguage !== null
          ? ti('appliedWithCv', { n: applied, slot })
          : ti('applied', { n: applied }),
    });
  };

  return (
    <div className="space-y-10">
      <header className="space-y-2">
        {returnTo ? (
          <Link
            href={returnTo}
            className="inline-flex items-center gap-2 text-sm text-text-2 underline-offset-4 hover:text-foreground hover:underline"
          >
            <Icon name="arrowLeft" />
            {t('backToJob')}
          </Link>
        ) : null}
        <h1 className="font-condensed text-4xl font-semibold tracking-tight sm:text-5xl">
          {t('title')}
        </h1>
        <p className="max-w-[60ch] text-text-2">{t('lead')}</p>
      </header>

      <PhotoCard profile={profile} onChange={onProfileChange} onPendingChange={setPhotoPending} />

      {review ? (
        <ImportReview
          fileName={review.file.name}
          form={form}
          proposal={review.proposal}
          cvs={profile.cvs}
          accountLocale={profile.locale}
          onApply={(drafts, selected, cvLanguage) =>
            void onApplyProposal(drafts, selected, cvLanguage)
          }
          onDiscard={() => {
            setDiscarded(true);
            setReview(null);
          }}
        />
      ) : (
        <CvImport
          focusOnMount={discarded}
          status={
            imported
              ? 'imported'
              : profile.cvs.es !== undefined || profile.cvs.en !== undefined
                ? 'ready'
                : 'idle'
          }
          onProposal={(proposal, file) => {
            setBanner(null);
            setDiscarded(false);
            setReview({ proposal, file });
          }}
        />
      )}

      {banner ? (
        <Notice ref={bannerRef} tone={banner.tone}>
          {banner.text}
        </Notice>
      ) : null}

      <CvCard profile={profile} onChange={onProfileChange} />

      <form
        noValidate
        aria-labelledby={`${uid}-form-title`}
        onSubmit={(event) => void onSubmit(event)}
        className="space-y-10"
      >
        <h2 id={`${uid}-form-title`} className="sr-only">
          {t('formTitle')}
        </h2>
        <fieldset className="space-y-5" disabled={saving}>
          <legend className="mb-4 font-condensed text-2xl font-medium">{t('sectionBasics')}</legend>
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              id={`${uid}-name`}
              label={t('fields.name')}
              autoComplete="name"
              value={form.name}
              maxLength={CANDIDATE_NAME_MAX}
              onChange={(event) => {
                set('name', event.target.value);
              }}
              {...fieldError('name')}
            />
            <TextField
              id={`${uid}-headline`}
              label={t('fields.headline')}
              hint={t('headlineHint')}
              value={form.headline}
              maxLength={CANDIDATE_HEADLINE_MAX}
              onChange={(event) => {
                set('headline', event.target.value);
              }}
              {...fieldError('headline')}
            />
            <TextField
              id={`${uid}-location`}
              label={t('fields.location')}
              hint={t('locationHint')}
              autoComplete="address-level2"
              value={form.location}
              maxLength={CANDIDATE_LOCATION_MAX}
              onChange={(event) => {
                set('location', event.target.value);
              }}
              {...fieldError('location')}
            />
            <TextField
              id={`${uid}-phone`}
              type="tel"
              label={t('fields.phone')}
              autoComplete="tel"
              inputMode="tel"
              value={form.phone}
              maxLength={32}
              onChange={(event) => {
                set('phone', event.target.value);
              }}
              {...fieldError('phone')}
            />
          </div>
          <TextArea
            id={`${uid}-summary`}
            label={t('fields.summary')}
            hint={t('summaryHint')}
            rows={6}
            value={form.summary}
            maxLength={CANDIDATE_SUMMARY_MAX}
            aside={
              <span className="font-mono text-xs tabular-nums text-text-3">
                {form.summary.length}/{CANDIDATE_SUMMARY_MAX}
              </span>
            }
            onChange={(event) => {
              set('summary', event.target.value);
            }}
            error={errorText('summary')}
          />
        </fieldset>

        <fieldset className="space-y-6" disabled={saving}>
          <legend className="mb-4 font-condensed text-2xl font-medium">{t('sectionLinks')}</legend>
          <TokenInput
            id={`${uid}-links`}
            label={t('fields.links')}
            hint={t('linksHint', { max: CANDIDATE_LINKS_MAX })}
            values={form.links}
            onChange={(values) => {
              set('links', values);
            }}
            normalize={normalizeLink}
            max={CANDIDATE_LINKS_MAX}
            placeholder="https://github.com/…"
            error={errorText('links')}
            labels={{
              remove: (token) => t('linkRemove', { token }),
              rejected: (tokens) => t('linkRejected', { tokens }),
              added: (n) => t('linkAdded', { n }),
              clear: t('linkClear'),
            }}
          />
          <LanguageList
            id={`${uid}-languages`}
            values={form.languages}
            onChange={(values) => {
              set('languages', values);
            }}
            error={errorText('languages')}
            disabled={saving}
          />
          <SegmentedControl
            name={`${uid}-locale`}
            legend={t('locale')}
            size="sm"
            value={form.locale}
            onChange={(value: Locale) => {
              set('locale', value);
            }}
            options={[
              { value: 'es', label: t('localeEs') },
              { value: 'en', label: t('localeEn') },
            ]}
            className="w-56"
          />
        </fieldset>

        <dl className="grid gap-4 border border-border bg-panel px-4 py-4 text-sm sm:grid-cols-2">
          <div className="space-y-1">
            <dt className="text-text-3">{t('email')}</dt>
            <dd className="break-all font-mono text-text-2">{profile.email}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-text-3">{t('signInMethods')}</dt>
            <dd className="text-text-2">
              {profile.signInMethods
                .map((method) => t(method === 'google' ? 'methodGoogle' : 'methodEmail'))
                .join(', ')}
            </dd>
          </div>
        </dl>

        <div
          className={cn(
            'sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background/95 px-4 py-3 backdrop-blur-sm sm:mx-0 sm:px-0',
          )}
        >
          <p className="text-sm text-text-3" aria-live="polite">
            {dirty ? (
              <span className="inline-flex items-center gap-2 text-amber-text">
                <span aria-hidden className="size-1.5 bg-amber" />
                {t('unsaved')}
              </span>
            ) : (
              t('upToDate')
            )}
          </p>
          <Button type="submit" loading={saving} disabled={!dirty && !saving}>
            <Icon name="check" />
            {saving ? t('saving') : t('save')}
          </Button>
        </div>
      </form>

      <PrivacyPanel profile={profile} />

      <ConfirmDialog
        open={guard.pending !== null}
        title={t('leaveTitle')}
        confirmLabel={t('leaveConfirm')}
        cancelLabel={t('leaveCancel')}
        tone="danger"
        onConfirm={guard.leave}
        onCancel={guard.stay}
      >
        {t('leaveBody')}
      </ConfirmDialog>
    </div>
  );
}
