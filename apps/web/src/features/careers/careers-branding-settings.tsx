'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  COMPANY_SIZES,
  LOGO_MAX_BYTES,
  LOGO_MIME_TYPES,
  ORG_ABOUT_MAX,
  ORG_INDUSTRY_MAX,
  ORG_WEBSITE_MAX,
  careersProfileInputSchema,
  companySizeSchema,
  type CareersProfile,
  type CareersSettings,
  type CompanySize,
} from '@hiremind/shared';
import {
  BrandMark,
  Button,
  buttonVariants,
  FileDrop,
  HudFrame,
  Icon,
  MonoLabel,
  Notice,
  PageHeader,
  SelectField,
  Skeleton,
  TextArea,
  TextField,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { careersApi, careersPath } from '@/lib/api/careers';
import { CareersBrandSettings } from './careers-brand-settings';
import { CareersEmbedPanel } from './careers-embed-panel';
import { isApiError } from '@/lib/api/errors';
import { logoPath, safeWebsite, websiteHost } from '@/lib/careers/posting';

interface ProfileDraft {
  readonly about: string;
  readonly website: string;
  readonly size: CompanySize | '';
  readonly industry: string;
}

type ProfileField = keyof ProfileDraft;

function draftOf(profile: CareersProfile): ProfileDraft {
  return {
    about: profile.about ?? '',
    website: profile.website ?? '',
    size: profile.size ?? '',
    industry: profile.industry ?? '',
  };
}

/**
 * Ajustes → Página de empleos: la marca pública de la empresa (logo, sobre nosotros, sitio web,
 * tamaño e industria) con vista previa, la marca fase B (color con sus tonos AA, lema, compromiso de
 * respuesta, datos, valores, beneficios y redes) y el código para insertar las vacantes en otro sitio. Solo el OWNER edita (la API también lo exige); el resto
 * del equipo la ve en lectura. Una demo no tiene página pública.
 */
export function CareersBrandingSettings() {
  const t = useTranslations('careersBranding');
  const session = useSession();
  const orgId = session.organization.id;
  const { state, reload, replace } = useResource(`careers:${orgId}`, (signal) =>
    careersApi.settings(orgId, signal),
  );

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede')}
        actions={
          <Link href="/app/applications" className={buttonVariants({ variant: 'ghost' })}>
            ← {t('back')}
          </Link>
        }
      />
      <LoadState
        resource={state}
        onRetry={reload}
        loadingLabel={t('loading')}
        skeleton={
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <Skeleton className="h-96" />
            <Skeleton className="h-64" />
          </div>
        }
      >
        {(settings) =>
          settings.available ? (
            <div className="space-y-12">
              <Branding
                orgId={orgId}
                orgName={session.organization.name}
                canEdit={session.role === 'OWNER'}
                settings={settings}
                onChange={replace}
              />
              <CareersBrandSettings
                orgId={orgId}
                orgName={session.organization.name}
                logo={logoPath(settings.slug, settings.profile.logoVersion)}
                canEdit={session.role === 'OWNER'}
                settings={settings}
                onChange={replace}
              />
              <CareersEmbedPanel slug={settings.slug} orgName={session.organization.name} />
            </div>
          ) : (
            <Notice tone="info">{t('unavailable')}</Notice>
          )
        }
      </LoadState>
    </div>
  );
}

function Branding({
  orgId,
  orgName,
  canEdit,
  settings,
  onChange,
}: {
  orgId: string;
  orgName: string;
  canEdit: boolean;
  settings: CareersSettings;
  onChange: (settings: CareersSettings) => void;
}) {
  const t = useTranslations('careersBranding');
  const tc = useTranslations('careers.company');
  const apiErrorText = useApiErrorText();
  const [draft, setDraft] = useState<ProfileDraft>(() => draftOf(settings.profile));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ProfileField, true>>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'pass' | 'fail'; text: string } | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  // Aviso del logo en su propia sección (cerca de donde se actuó, también en móvil).
  const [logoNotice, setLogoNotice] = useState<string | null>(null);
  const [logoBusy, setLogoBusy] = useState<'upload' | 'remove' | null>(null);
  // Tras quitar el logo, el foco va al campo de subir. Se espera a que el campo vuelva a estar
  // habilitado (logoBusy === null ya pintado): enfocar antes no hace nada sobre un input deshabilitado
  // y el foco caía al <body> según cuándo llegara el siguiente cuadro.
  const focusUpload = useRef(false);
  useEffect(() => {
    if (!focusUpload.current || logoBusy !== null) return;
    focusUpload.current = false;
    document.getElementById('branding-logo')?.focus();
  }, [logoBusy]);

  const profile = settings.profile;
  const logo = logoPath(settings.slug, profile.logoVersion);

  const edit = (next: Partial<ProfileDraft>) => {
    setDraft((current) => ({ ...current, ...next }));
    setFieldErrors((current) => {
      const copy = { ...current };
      for (const key of Object.keys(next)) delete copy[key as ProfileField];
      return copy;
    });
    setNotice(null);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = careersProfileInputSchema.safeParse({
      about: draft.about,
      website: draft.website,
      size: draft.size === '' ? null : draft.size,
      industry: draft.industry,
    });
    if (!parsed.success) {
      const errors: Partial<Record<ProfileField, true>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === 'about' || key === 'website' || key === 'size' || key === 'industry') {
          errors[key] = true;
        }
      }
      setFieldErrors(errors);
      const first = Object.keys(errors)[0];
      if (first) document.getElementById(`branding-${first}`)?.focus();
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const updated = await careersApi.updateProfile(orgId, parsed.data);
      onChange(updated);
      setDraft(draftOf(updated.profile));
      setNotice({ tone: 'pass', text: t('saved') });
    } catch (caught) {
      setNotice({
        tone: 'fail',
        text: apiErrorText(isApiError(caught) ? caught.code : 'internal') ?? t('save'),
      });
    } finally {
      setSaving(false);
    }
  };

  const upload = async (file: File | null) => {
    if (!file) return;
    setLogoError(null);
    setLogoNotice(null);
    // Revisión rápida en el navegador; la de verdad (bytes mágicos, dimensiones, metadatos) es del
    // servidor.
    if (!(LOGO_MIME_TYPES as readonly string[]).includes(file.type)) {
      setLogoError(t('logoType'));
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      setLogoError(t('logoTooLarge'));
      return;
    }
    setLogoBusy('upload');
    try {
      onChange(await careersApi.uploadLogo(orgId, file));
      setLogoNotice(t('logoUploaded'));
    } catch (caught) {
      const status = isApiError(caught) ? caught.status : 0;
      setLogoError(
        status === 413
          ? t('logoTooLarge')
          : status === 415
            ? t('logoType')
            : status === 422
              ? t('logoInvalid')
              : apiErrorText(isApiError(caught) ? caught.code : 'internal'),
      );
    } finally {
      setLogoBusy(null);
    }
  };

  const removeLogo = async () => {
    setLogoError(null);
    setLogoNotice(null);
    setLogoBusy('remove');
    try {
      onChange(await careersApi.deleteLogo(orgId));
      setLogoNotice(t('logoRemoved'));
      // El botón "Quitar logo" desaparece con el logo: el foco pasa al campo de subir (si no,
      // caería al <body>). Lo hace el efecto de arriba, cuando el campo ya está habilitado.
      focusUpload.current = true;
    } catch (caught) {
      setLogoError(apiErrorText(isApiError(caught) ? caught.code : 'internal'));
    } finally {
      setLogoBusy(null);
    }
  };

  // Vista previa con lo que se está escribiendo (el sitio solo si ya es https válido).
  const previewAbout = draft.about.trim();
  const previewWebsite = safeWebsite(draft.website.trim() === '' ? null : draft.website.trim());
  const previewSize = companySizeSchema.safeParse(draft.size);
  const previewIndustry = draft.industry.trim();

  return (
    <div className="space-y-6">
      {canEdit ? null : <Notice tone="info">{t('ownerOnly')}</Notice>}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-8">
          <section aria-labelledby="branding-logo-title" className="space-y-4">
            <h2 id="branding-logo-title" className="label-mono text-text-3">
              {t('logo')}
            </h2>
            <div className="flex flex-col gap-5 border border-border bg-panel p-4 sm:flex-row sm:items-start sm:p-5">
              <BrandMark name={orgName} src={logo} size="md" />
              <div className="min-w-0 flex-1 space-y-3">
                {canEdit ? (
                  <FileDrop
                    id="branding-logo"
                    label={logo ? t('logoReplace') : t('logoUpload')}
                    prompt={logoBusy === 'upload' ? t('logoUploading') : t('logoPrompt')}
                    accept={LOGO_MIME_TYPES.join(',')}
                    hint={t('logoHint')}
                    disabled={logoBusy !== null}
                    onFile={(file) => void upload(file)}
                    {...(logoError ? { error: logoError } : {})}
                  />
                ) : (
                  <p className="text-sm text-text-2">{logo ? t('logoHint') : t('logoNone')}</p>
                )}
                {canEdit && logo ? (
                  <Button
                    variant="danger"
                    size="sm"
                    loading={logoBusy === 'remove'}
                    disabled={logoBusy !== null}
                    onClick={() => void removeLogo()}
                  >
                    {t('logoRemove')}
                  </Button>
                ) : null}
                {canEdit && !logo ? <p className="text-xs text-text-3">{t('logoNone')}</p> : null}
              </div>
            </div>
            <div aria-live="polite">
              {logoNotice ? <Notice tone="pass">{logoNotice}</Notice> : null}
            </div>
          </section>

          <form
            noValidate
            onSubmit={(event) => void save(event)}
            aria-labelledby="branding-profile-title"
            className="space-y-5"
          >
            <h2 id="branding-profile-title" className="label-mono text-text-3">
              {tc('facts')}
            </h2>
            <TextArea
              id="branding-about"
              label={t('about')}
              hint={t('aboutHint')}
              placeholder={t('aboutPlaceholder')}
              rows={5}
              maxLength={ORG_ABOUT_MAX}
              value={draft.about}
              disabled={!canEdit}
              aside={
                <span className="font-mono text-xs tabular-nums text-text-3">
                  {draft.about.length}/{ORG_ABOUT_MAX}
                </span>
              }
              onChange={(event) => {
                edit({ about: event.target.value });
              }}
              {...(fieldErrors.about ? { error: t('aboutHint') } : {})}
            />
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <TextField
                id="branding-website"
                type="url"
                inputMode="url"
                label={t('website')}
                hint={t('websiteHint')}
                placeholder="https://"
                autoComplete="url"
                spellCheck={false}
                maxLength={ORG_WEBSITE_MAX}
                value={draft.website}
                disabled={!canEdit}
                onChange={(event) => {
                  edit({ website: event.target.value });
                }}
                {...(fieldErrors.website ? { error: t('websiteInvalid') } : {})}
              />
              <SelectField
                id="branding-size"
                label={t('size')}
                value={draft.size}
                disabled={!canEdit}
                onChange={(event) => {
                  const parsed = companySizeSchema.safeParse(event.target.value);
                  edit({ size: parsed.success ? parsed.data : '' });
                }}
              >
                <option value="">{t('sizeNone')}</option>
                {COMPANY_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {t(`sizes.${size}`)}
                  </option>
                ))}
              </SelectField>
            </div>
            <TextField
              id="branding-industry"
              label={t('industry')}
              hint={t('industryHint')}
              maxLength={ORG_INDUSTRY_MAX}
              autoComplete="off"
              value={draft.industry}
              disabled={!canEdit}
              className="sm:max-w-sm"
              onChange={(event) => {
                edit({ industry: event.target.value });
              }}
              {...(fieldErrors.industry ? { error: t('industryHint') } : {})}
            />
            {canEdit ? (
              <Button type="submit" loading={saving}>
                {t('save')}
              </Button>
            ) : null}
          </form>
          <div aria-live="polite">
            {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
          </div>
        </div>

        <aside
          aria-labelledby="branding-preview-title"
          className="space-y-3 lg:sticky lg:top-24 lg:self-start"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 id="branding-preview-title" className="label-mono text-text-3">
              {t('previewTitle')}
            </h2>
            <a
              href={careersPath(settings.slug)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-sm text-text-2 hover:text-foreground"
            >
              <Icon name="external" size={14} />
              {t('preview')}
              <span className="sr-only">{t('newTab')}</span>
            </a>
          </div>
          <HudFrame className="space-y-4 p-5">
            <div className="flex items-center gap-4">
              <BrandMark name={orgName} src={logo} size="sm" decorative />
              <p className="min-w-0 break-words font-condensed text-2xl font-semibold leading-tight">
                {orgName}
              </p>
            </div>
            {previewAbout !== '' ? (
              <p className="line-clamp-6 whitespace-pre-line text-sm text-text-2">{previewAbout}</p>
            ) : null}
            {previewIndustry !== '' || previewSize.success || previewWebsite !== null ? (
              <dl className="space-y-2 border-t border-border pt-3 text-sm">
                {previewIndustry !== '' ? (
                  <PreviewFact icon="layers" label={tc('industry')} value={previewIndustry} />
                ) : null}
                {previewSize.success ? (
                  <PreviewFact
                    icon="users"
                    label={tc('size')}
                    value={tc(`sizes.${previewSize.data}`)}
                  />
                ) : null}
                {previewWebsite !== null ? (
                  <PreviewFact
                    icon="globe"
                    label={tc('website')}
                    value={websiteHost(previewWebsite)}
                  />
                ) : null}
              </dl>
            ) : null}
            <MonoLabel className="block text-text-3">{careersPath(settings.slug)}</MonoLabel>
          </HudFrame>
        </aside>
      </div>
    </div>
  );
}

function PreviewFact({
  icon,
  label,
  value,
}: {
  icon: 'layers' | 'users' | 'globe';
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <Icon name={icon} size={14} className="text-text-3" />
      <dt className="sr-only">{label}</dt>
      <dd className="min-w-0 break-words text-text-2">{value}</dd>
    </div>
  );
}
