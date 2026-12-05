'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId, useMemo, useState, type FormEvent } from 'react';
import {
  BRAND_BACKGROUNDS,
  BRAND_HEX_PATTERN,
  CAREERS_FOUNDED_MIN,
  CAREERS_PERK_MAX,
  CAREERS_PERKS_MAX,
  CAREERS_SLA_MAX_DAYS,
  CAREERS_SLA_MIN_DAYS,
  CAREERS_TAGLINE_MAX,
  CAREERS_VALUE_TEXT_MAX,
  CAREERS_VALUE_TITLE_MAX,
  CAREERS_VALUES_MAX,
  COUNTRY_CODES,
  LOCATION_CITY_MAX,
  SOCIAL_LINK_MAX,
  SOCIAL_NETWORKS,
  careersBrandInputSchema,
  contrastRatio,
  countryCodeSchema,
  deriveBrand,
  safeSocialLink,
  type BrandTheme,
  type BrandThemeName,
  type CareersBrand,
  type CareersSettings,
  type CountryCode,
  type SocialNetwork,
} from '@hiremind/shared';
import {
  BrandMark,
  BrandScope,
  Button,
  buttonVariants,
  cn,
  HudFrame,
  Icon,
  ListInput,
  Notice,
  ReorderControls,
  SaveIndicator,
  SelectField,
  TextArea,
  TextField,
  type SaveState,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { careersApi, careersPath } from '@/lib/api/careers';
import { isApiError } from '@/lib/api/errors';
import { countryName } from '@/lib/careers/posting';

interface ValueDraft {
  readonly key: number;
  readonly title: string;
  readonly text: string;
}

interface BrandDraft {
  readonly color: string;
  readonly tagline: string;
  readonly sla: string;
  readonly founded: string;
  readonly city: string;
  readonly country: CountryCode | '';
  readonly values: readonly ValueDraft[];
  readonly perks: readonly string[];
  readonly social: Readonly<Record<SocialNetwork, string>>;
}

/** Campos con error, por id de campo (se enfoca el primero al guardar). */
type FieldErrors = Partial<Record<string, string>>;

let valueKey = 0;
const nextKey = () => (valueKey += 1);

function draftOf(brand: CareersBrand): BrandDraft {
  return {
    color: brand.brandColor ?? '',
    tagline: brand.tagline ?? '',
    sla: brand.responseSlaDays === null ? '' : String(brand.responseSlaDays),
    founded: brand.foundedYear === null ? '' : String(brand.foundedYear),
    city: brand.headquarters?.city ?? '',
    country: brand.headquarters?.country ?? '',
    values: brand.values.map((value) => ({ key: nextKey(), ...value })),
    perks: brand.perks,
    social: {
      linkedin: brand.socialLinks.linkedin ?? '',
      github: brand.socialLinks.github ?? '',
      x: brand.socialLinks.x ?? '',
      instagram: brand.socialLinks.instagram ?? '',
    },
  };
}

/** '' -> null; un número entero o NaN (el esquema lo rechaza y se marca el campo). */
const numberOrNull = (raw: string): number | null => (raw.trim() === '' ? null : Number(raw));

/** Lo que se manda a PUT /careers/brand (el esquema decide si vale). */
function inputOf(draft: BrandDraft) {
  const city = draft.city.trim();
  return {
    brandColor: draft.color.trim() === '' ? null : draft.color.trim(),
    tagline: draft.tagline,
    responseSlaDays: numberOrNull(draft.sla),
    foundedYear: numberOrNull(draft.founded),
    // Ciudad y país van juntos: con uno solo, el esquema marca el que falta.
    headquarters:
      city === '' && draft.country === ''
        ? null
        : { city: draft.city, country: draft.country === '' ? 'XX' : draft.country },
    values: draft.values.map((value) => ({ title: value.title, text: value.text })),
    perks: [...draft.perks],
    socialLinks: draft.social,
  };
}

/** Color que se puede previsualizar ya (#rrggbb, sin importar mayúsculas). */
function previewColor(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  return BRAND_HEX_PATTERN.test(value) ? value : null;
}

/**
 * Ajustes → Página de empleos → Marca (fase B): el color de la marca con vista previa en ambos
 * temas y los tonos que la página usará (derivados con deriveBrandTokens, el mismo cálculo de la
 * API, con su contraste), el lema, el compromiso de respuesta, año de fundación, sede, valores,
 * beneficios de toda la empresa y redes. Solo el OWNER edita (la API también lo exige).
 */
export function CareersBrandSettings({
  orgId,
  orgName,
  logo,
  canEdit,
  settings,
  onChange,
}: {
  orgId: string;
  orgName: string;
  logo: string | null;
  canEdit: boolean;
  settings: CareersSettings;
  onChange: (settings: CareersSettings) => void;
}) {
  const t = useTranslations('careersBranding.brand');
  const locale = useLocale();
  const apiErrorText = useApiErrorText();
  const uid = useId();
  const [draft, setDraft] = useState<BrandDraft>(() => draftOf(settings.brand));
  const [saved, setSaved] = useState<string>(() =>
    JSON.stringify(inputOf(draftOf(settings.brand))),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [state, setState] = useState<SaveState>('idle');
  const [failure, setFailure] = useState<string | null>(null);

  const dirty = JSON.stringify(inputOf(draft)) !== saved;
  const color = previewColor(draft.color);
  const derivation = useMemo(() => deriveBrand(color), [color]);
  const countries = useMemo(
    () =>
      COUNTRY_CODES.map((code) => ({ code, name: countryName(code, locale) })).sort((a, b) =>
        a.name.localeCompare(b.name, locale),
      ),
    [locale],
  );

  const edit = (patch: Partial<BrandDraft>, fields: readonly string[] = []) => {
    setDraft((current) => ({ ...current, ...patch }));
    if (fields.length > 0) {
      setErrors((current) => {
        const copy = { ...current };
        for (const field of fields) delete copy[field];
        return copy;
      });
    }
    setFailure(null);
    setState('dirty');
  };

  const fieldId = (name: string) => `brand-${name}`;

  /** Traduce los issues de Zod a campos del formulario (sin textos técnicos). */
  const errorsOf = (issues: readonly { path: readonly PropertyKey[] }[]): FieldErrors => {
    const out: FieldErrors = {};
    for (const issue of issues) {
      const [head, index, leaf] = issue.path;
      if (head === 'brandColor') out[fieldId('color')] = t('colorInvalid');
      else if (head === 'tagline') out[fieldId('tagline')] = t('taglineHelp');
      else if (head === 'responseSlaDays') out[fieldId('sla')] = t('slaInvalid');
      else if (head === 'foundedYear') out[fieldId('founded')] = t('foundedInvalid');
      else if (head === 'headquarters') {
        if (index === 'country') out[fieldId('country')] = t('hqCountryMissing');
        else out[fieldId('city')] = t('hqCityInvalid');
      } else if (head === 'values' && typeof index === 'number') {
        out[fieldId(`value-${String(index)}-${leaf === 'text' ? 'text' : 'title'}`)] =
          t('valueInvalid');
      } else if (head === 'perks') out[fieldId('perks')] = t('perksInvalid');
      else if (head === 'socialLinks' && typeof index === 'string') {
        out[fieldId(`social-${index}`)] = t('socialInvalid', {
          network: t(`networks.${index as SocialNetwork}`),
        });
      }
    }
    return out;
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!canEdit) return;
    const parsed = careersBrandInputSchema.safeParse(inputOf(draft));
    if (!parsed.success) {
      const found = errorsOf(parsed.error.issues);
      setErrors(found);
      setState('error');
      const first = Object.keys(found)[0];
      if (first) document.getElementById(first)?.focus();
      return;
    }
    setState('saving');
    setFailure(null);
    try {
      const updated = await careersApi.updateBrand(orgId, parsed.data);
      onChange(updated);
      const next = draftOf(updated.brand);
      setDraft(next);
      setSaved(JSON.stringify(inputOf(next)));
      setErrors({});
      setState('saved');
    } catch (caught) {
      setState('error');
      setFailure(apiErrorText(isApiError(caught) ? caught.code : 'internal') ?? t('saveFailed'));
    }
  };

  const moveValue = (index: number, delta: -1 | 1) => {
    const values = [...draft.values];
    const target = index + delta;
    const item = values[index];
    const other = values[target];
    if (item === undefined || other === undefined) return;
    values[index] = other;
    values[target] = item;
    edit({ values });
  };

  const socialError = (network: SocialNetwork, raw: string): string | undefined => {
    const value = raw.trim();
    if (value === '' || safeSocialLink(network, value) !== null) return undefined;
    return t('socialInvalid', { network: t(`networks.${network}`) });
  };

  const stateLabel: Record<SaveState, string> = {
    idle: t('stateIdle'),
    dirty: t('stateDirty'),
    saving: t('stateSaving'),
    saved: t('stateSaved'),
    error: t('stateError'),
    locked: t('stateLocked'),
  };

  // Vista previa (oscuro y claro): se pinta dos veces, una visible por breakpoint (la otra queda en
  // display:none, fuera del árbol de accesibilidad), para que en móvil quede junto al color.
  const renderPreview = (headingId: string) => (
    <>
      <div className="flex items-center justify-between gap-3">
        <h3 id={headingId} className="label-mono text-text-3">
          {t('preview')}
        </h3>
        <a
          href={careersPath(settings.slug)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-sm text-text-2 hover:text-foreground"
        >
          <Icon name="external" size={14} />
          {t('openPage')}
          <span className="sr-only">{t('newTab')}</span>
        </a>
      </div>
      {(['dark', 'light'] as const).map((theme) => (
        <BrandPreview
          key={theme}
          theme={theme}
          tokens={derivation.tokens?.[theme] ?? null}
          orgName={orgName}
          logo={logo}
          tagline={draft.tagline.trim()}
          labels={{
            theme: theme === 'dark' ? t('themeDark') : t('themeLight'),
            cta: t('previewCta'),
            row: t('previewRow'),
            rowMeta: t('previewRowMeta'),
            link: t('previewLink'),
          }}
        />
      ))}
    </>
  );

  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-6">
      <div className="space-y-2 border-t border-border pt-6">
        <h2 id={`${uid}-title`} className="label-mono text-text-3">
          {t('title')}
        </h2>
        <p className="max-w-[62ch] text-sm text-text-2">{t('lede')}</p>
      </div>
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <form
          noValidate
          onSubmit={(event) => void save(event)}
          aria-labelledby={`${uid}-title`}
          className="min-w-0 space-y-8"
        >
          <fieldset className="space-y-4" disabled={!canEdit}>
            <legend className="mb-3 font-condensed text-lg font-semibold">{t('color')}</legend>
            <p className="text-sm text-text-2">{t('colorHelp')}</p>
            <div className="flex flex-wrap items-start gap-3">
              <div className="space-y-2">
                <label htmlFor={fieldId('color-picker')} className="label-mono block text-text-2">
                  {t('colorPicker')}
                </label>
                {/* Selector nativo: accesible por teclado y sin dependencias. */}
                <input
                  id={fieldId('color-picker')}
                  type="color"
                  value={color ?? '#ffb224'}
                  onChange={(event) => {
                    edit({ color: event.target.value }, [fieldId('color')]);
                  }}
                  className="block h-11 w-14 cursor-pointer border border-border bg-panel p-1 disabled:cursor-not-allowed"
                />
              </div>
              <TextField
                id={fieldId('color')}
                label={t('colorHex')}
                placeholder="#0057ff"
                autoComplete="off"
                spellCheck={false}
                maxLength={7}
                value={draft.color}
                className="w-36 font-mono"
                onChange={(event) => {
                  edit({ color: event.target.value }, [fieldId('color')]);
                }}
                {...(errors[fieldId('color')] ? { error: errors[fieldId('color')] ?? '' } : {})}
              />
              {draft.color !== '' ? (
                <Button
                  type="button"
                  variant="ghost"
                  // Alineado con los campos (debajo de la altura de su etiqueta).
                  className="mt-6"
                  onClick={() => {
                    edit({ color: '' }, [fieldId('color')]);
                    requestAnimationFrame(() => document.getElementById(fieldId('color'))?.focus());
                  }}
                >
                  {t('clear')}
                </Button>
              ) : null}
            </div>
            <div aria-live="polite" className="space-y-3">
              {color !== null && derivation.tokens === null ? (
                <Notice tone="warn">{t('fallback')}</Notice>
              ) : null}
              {derivation.tokens !== null && derivation.adjusted.length > 0 ? (
                <Notice tone="info">
                  {t('adjusted', {
                    themes:
                      derivation.adjusted.length === 2
                        ? 'both'
                        : (derivation.adjusted[0] ?? 'both'),
                  })}
                </Notice>
              ) : null}
            </div>
            <div className="space-y-3 lg:hidden">{renderPreview(`${uid}-preview-sm`)}</div>
            {derivation.tokens !== null ? (
              <DerivedTokens
                dark={derivation.tokens.dark}
                light={derivation.tokens.light}
                labels={{
                  title: t('derived'),
                  dark: t('themeDark'),
                  light: t('themeLight'),
                  brand: t('tokenBrand'),
                  brandText: t('tokenText'),
                  brandMark: t('tokenMark'),
                  onBrand: t('tokenOnBrand'),
                  ratio: (ratio) => t('ratio', { ratio }),
                }}
              />
            ) : null}
          </fieldset>

          <fieldset className="space-y-5" disabled={!canEdit}>
            <legend className="mb-3 font-condensed text-lg font-semibold">{t('story')}</legend>
            <TextField
              id={fieldId('tagline')}
              label={t('tagline')}
              hint={t('taglineHelp')}
              maxLength={CAREERS_TAGLINE_MAX}
              autoComplete="off"
              value={draft.tagline}
              // El contador se lee junto a la ayuda al enfocar (aria-describedby), sin anunciar
              // cada tecla; el error, si lo hay, va primero.
              aria-describedby={[
                errors[fieldId('tagline')] ? `${fieldId('tagline')}-error` : null,
                `${fieldId('tagline')}-hint`,
                `${fieldId('tagline')}-count`,
              ]
                .filter(Boolean)
                .join(' ')}
              trailing={
                <span
                  id={`${fieldId('tagline')}-count`}
                  className="shrink-0 pr-3 font-mono text-xs tabular-nums text-text-3"
                >
                  <span className="sr-only">{t('taglineCount')} </span>
                  {draft.tagline.length}/{CAREERS_TAGLINE_MAX}
                </span>
              }
              onChange={(event) => {
                edit({ tagline: event.target.value }, [fieldId('tagline')]);
              }}
              {...(errors[fieldId('tagline')] ? { error: errors[fieldId('tagline')] ?? '' } : {})}
            />
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <TextField
                id={fieldId('sla')}
                type="number"
                inputMode="numeric"
                min={CAREERS_SLA_MIN_DAYS}
                max={CAREERS_SLA_MAX_DAYS}
                step={1}
                label={t('sla')}
                hint={t('slaHelp')}
                value={draft.sla}
                onChange={(event) => {
                  edit({ sla: event.target.value }, [fieldId('sla')]);
                }}
                {...(errors[fieldId('sla')] ? { error: errors[fieldId('sla')] ?? '' } : {})}
              />
              <TextField
                id={fieldId('founded')}
                type="number"
                inputMode="numeric"
                min={CAREERS_FOUNDED_MIN}
                max={new Date().getFullYear()}
                step={1}
                label={t('founded')}
                value={draft.founded}
                onChange={(event) => {
                  edit({ founded: event.target.value }, [fieldId('founded')]);
                }}
                {...(errors[fieldId('founded')] ? { error: errors[fieldId('founded')] ?? '' } : {})}
              />
            </div>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <TextField
                id={fieldId('city')}
                label={t('hqCity')}
                maxLength={LOCATION_CITY_MAX}
                autoComplete="off"
                value={draft.city}
                onChange={(event) => {
                  edit({ city: event.target.value }, [fieldId('city')]);
                }}
                {...(errors[fieldId('city')] ? { error: errors[fieldId('city')] ?? '' } : {})}
              />
              <SelectField
                id={fieldId('country')}
                label={t('hqCountry')}
                value={draft.country}
                onChange={(event) => {
                  const parsed = countryCodeSchema.safeParse(event.target.value);
                  edit({ country: parsed.success ? parsed.data : '' }, [fieldId('country')]);
                }}
                {...(errors[fieldId('country')] ? { error: errors[fieldId('country')] ?? '' } : {})}
              >
                <option value="">{t('hqNone')}</option>
                {countries.map((country) => (
                  <option key={country.code} value={country.code}>
                    {country.name}
                  </option>
                ))}
              </SelectField>
            </div>
          </fieldset>

          <fieldset className="space-y-4" disabled={!canEdit}>
            <legend className="mb-3 font-condensed text-lg font-semibold">{t('values')}</legend>
            <p className="text-sm text-text-2">{t('valuesHelp')}</p>
            {draft.values.length > 0 ? (
              <ol className="divide-y divide-border border-y border-border">
                {draft.values.map((value, index) => (
                  <li
                    key={value.key}
                    className="grid grid-cols-[2rem_minmax(0,1fr)] items-start gap-3 py-4 sm:grid-cols-[2rem_minmax(0,1fr)_auto]"
                  >
                    <span aria-hidden className="pt-8 font-mono text-sm tabular-nums text-text-3">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <div className="grid min-w-0 gap-3">
                      <TextField
                        id={fieldId(`value-${String(index)}-title`)}
                        label={t('valueTitle', { n: index + 1 })}
                        maxLength={CAREERS_VALUE_TITLE_MAX}
                        autoComplete="off"
                        value={value.title}
                        onChange={(event) => {
                          edit(
                            {
                              values: draft.values.map((item) =>
                                item.key === value.key
                                  ? { ...item, title: event.target.value }
                                  : item,
                              ),
                            },
                            [fieldId(`value-${String(index)}-title`)],
                          );
                        }}
                        {...(errors[fieldId(`value-${String(index)}-title`)]
                          ? { error: errors[fieldId(`value-${String(index)}-title`)] ?? '' }
                          : {})}
                      />
                      <TextArea
                        id={fieldId(`value-${String(index)}-text`)}
                        label={t('valueText', { n: index + 1 })}
                        maxLength={CAREERS_VALUE_TEXT_MAX}
                        rows={3}
                        value={value.text}
                        onChange={(event) => {
                          edit(
                            {
                              values: draft.values.map((item) =>
                                item.key === value.key
                                  ? {
                                      ...item,
                                      // Una sola línea (lineText): el área solo deja ver el texto
                                      // largo; Enter o un pegado con saltos se vuelven espacios.
                                      text: event.target.value.replace(/[\r\n]+/g, ' '),
                                    }
                                  : item,
                              ),
                            },
                            [fieldId(`value-${String(index)}-text`)],
                          );
                        }}
                        {...(errors[fieldId(`value-${String(index)}-text`)]
                          ? { error: errors[fieldId(`value-${String(index)}-text`)] ?? '' }
                          : {})}
                      />
                    </div>
                    <div className="col-start-2 flex items-center gap-2 sm:col-start-auto sm:pt-7">
                      <ReorderControls
                        index={index}
                        count={draft.values.length}
                        onMove={(delta) => {
                          moveValue(index, delta);
                        }}
                        upLabel={t('valueUp', { title: value.title || String(index + 1) })}
                        downLabel={t('valueDown', { title: value.title || String(index + 1) })}
                        handleLabel={t('valueHandle', { title: value.title || String(index + 1) })}
                        disabled={!canEdit}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={t('valueRemove', { title: value.title || String(index + 1) })}
                        onClick={() => {
                          edit({ values: draft.values.filter((item) => item.key !== value.key) });
                          requestAnimationFrame(() =>
                            document.getElementById(fieldId('value-add'))?.focus(),
                          );
                        }}
                      >
                        <Icon name="trash" size={14} />
                      </Button>
                    </div>
                  </li>
                ))}
              </ol>
            ) : null}
            {draft.values.length < CAREERS_VALUES_MAX ? (
              <Button
                id={fieldId('value-add')}
                type="button"
                variant="ghost"
                onClick={() => {
                  const index = draft.values.length;
                  edit({ values: [...draft.values, { key: nextKey(), title: '', text: '' }] });
                  requestAnimationFrame(() =>
                    document.getElementById(fieldId(`value-${String(index)}-title`))?.focus(),
                  );
                }}
              >
                <Icon name="plus" size={14} />
                {t('valueAdd')}
              </Button>
            ) : (
              <p id={fieldId('value-add')} tabIndex={-1} className="text-sm text-text-3">
                {t('valuesFull', { max: CAREERS_VALUES_MAX })}
              </p>
            )}
          </fieldset>

          <fieldset className="space-y-4" disabled={!canEdit}>
            <legend className="mb-3 font-condensed text-lg font-semibold">{t('perks')}</legend>
            <ListInput
              id={fieldId('perks')}
              label={t('perksLabel')}
              hint={t('perksHelp')}
              values={draft.perks}
              max={CAREERS_PERKS_MAX}
              maxLength={CAREERS_PERK_MAX}
              disabled={!canEdit}
              normalize={(raw) => {
                const value = raw.replace(/\s+/g, ' ').trim();
                return value.length > 0 && value.length <= CAREERS_PERK_MAX ? value : null;
              }}
              onChange={(perks) => {
                edit({ perks }, [fieldId('perks')]);
              }}
              labels={{
                placeholder: t('perksPlaceholder'),
                add: t('perksAdd'),
                remove: (item) => t('perksRemove', { item }),
                invalid: t('perksInvalid'),
                duplicate: t('perksDuplicate'),
                full: t('perksFull', { max: CAREERS_PERKS_MAX }),
              }}
              {...(errors[fieldId('perks')] ? { error: errors[fieldId('perks')] ?? '' } : {})}
            />
          </fieldset>

          <fieldset className="space-y-4" disabled={!canEdit}>
            <legend className="mb-3 font-condensed text-lg font-semibold">{t('social')}</legend>
            <p className="text-sm text-text-2">{t('socialHelp')}</p>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              {SOCIAL_NETWORKS.map((network) => {
                const id = fieldId(`social-${network}`);
                const error = errors[id] ?? socialError(network, draft.social[network]);
                return (
                  <TextField
                    key={network}
                    id={id}
                    type="url"
                    inputMode="url"
                    label={t(`networks.${network}`)}
                    placeholder={t(`placeholders.${network}`)}
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={SOCIAL_LINK_MAX}
                    value={draft.social[network]}
                    onChange={(event) => {
                      edit({ social: { ...draft.social, [network]: event.target.value } }, [id]);
                    }}
                    {...(error !== undefined ? { error } : {})}
                  />
                );
              })}
            </div>
          </fieldset>

          {canEdit ? (
            <div className="flex flex-wrap items-center gap-4 border-t border-border pt-5">
              <Button
                type="submit"
                loading={state === 'saving'}
                disabled={!dirty && state !== 'error'}
              >
                {t('save')}
              </Button>
              <SaveIndicator
                state={dirty && state !== 'saving' && state !== 'error' ? 'dirty' : state}
                label={
                  stateLabel[dirty && state !== 'saving' && state !== 'error' ? 'dirty' : state]
                }
              />
            </div>
          ) : null}
          <div aria-live="polite">{failure ? <Notice tone="fail">{failure}</Notice> : null}</div>
        </form>

        {/* Desde lg, columna fija a la derecha; en móvil va justo debajo del color (arriba). */}
        <aside
          aria-labelledby={`${uid}-preview`}
          className="hidden space-y-3 lg:sticky lg:top-24 lg:block lg:self-start"
        >
          {renderPreview(`${uid}-preview`)}
        </aside>
      </div>
    </section>
  );
}

/** Los cuatro tonos derivados por tema, en mono, con su contraste contra el fondo. */
function DerivedTokens({
  dark,
  light,
  labels,
}: {
  dark: BrandTheme;
  light: BrandTheme;
  labels: {
    title: string;
    dark: string;
    light: string;
    brand: string;
    brandText: string;
    brandMark: string;
    onBrand: string;
    ratio: (ratio: string) => string;
  };
}) {
  const rows: {
    key: keyof BrandTheme;
    label: string;
    against: (theme: BrandThemeName) => string;
  }[] = [
    { key: 'brand', label: labels.brand, against: (theme) => BRAND_BACKGROUNDS[theme].page },
    {
      key: 'brandText',
      label: labels.brandText,
      against: (theme) => BRAND_BACKGROUNDS[theme].panel,
    },
    {
      key: 'brandMark',
      label: labels.brandMark,
      against: (theme) => BRAND_BACKGROUNDS[theme].panel,
    },
    { key: 'onBrand', label: labels.onBrand, against: () => '' },
  ];
  const tokens = { dark, light };
  return (
    <div className="space-y-2">
      <p className="label-mono text-text-3">{labels.title}</p>
      <table className="w-full border-collapse font-mono text-xs">
        <thead>
          <tr className="text-left text-text-3">
            <th scope="col" className="sr-only">
              {labels.title}
            </th>
            <th scope="col" className="py-1.5 font-normal">
              {labels.dark}
            </th>
            <th scope="col" className="py-1.5 font-normal">
              {labels.light}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border border-y border-border">
          {rows.map((row) => (
            <tr key={row.key}>
              <th
                scope="row"
                className="py-2 pr-3 text-left font-sans text-sm font-normal text-text-2"
              >
                {row.label}
              </th>
              {(['dark', 'light'] as const).map((theme) => {
                const value = tokens[theme][row.key];
                const against = row.key === 'onBrand' ? tokens[theme].brand : row.against(theme);
                return (
                  <td key={theme} className="py-2 pr-3 tabular-nums text-foreground">
                    <div className="flex flex-wrap items-center gap-x-2">
                      <BrandScope theme={theme} tokens={tokens[theme]} className="inline-flex">
                        <span
                          aria-hidden
                          className={cn(
                            'inline-block size-3 border border-border',
                            row.key === 'brand' && 'bg-brand',
                            row.key === 'brandText' && 'bg-brand-text',
                            row.key === 'brandMark' && 'bg-brand-mark',
                            row.key === 'onBrand' && 'bg-on-brand',
                          )}
                        />
                      </BrandScope>
                      {value}
                      <span className="text-text-3">
                        {labels.ratio(contrastRatio(value, against).toFixed(1))}
                      </span>
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Vista previa en un tema: identidad, botón, fila con la regla de la marca y un enlace. */
function BrandPreview({
  theme,
  tokens,
  orgName,
  logo,
  tagline,
  labels,
}: {
  theme: BrandThemeName;
  tokens: BrandTheme | null;
  orgName: string;
  logo: string | null;
  tagline: string;
  labels: { theme: string; cta: string; row: string; rowMeta: string; link: string };
}) {
  return (
    <HudFrame className="p-0">
      <BrandScope theme={theme} tokens={tokens} className="space-y-4 p-4">
        <p className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-text-2">
          {labels.theme}
        </p>
        <div className="flex items-center gap-3">
          <BrandMark name={orgName} src={logo} size="sm" tone="brand" decorative />
          <p className="min-w-0 truncate font-condensed text-xl font-semibold">{orgName}</p>
        </div>
        {tagline !== '' ? (
          <p className="line-clamp-2 border-l-2 border-brand-mark pl-3 text-sm text-foreground">
            {tagline}
          </p>
        ) : null}
        {/* Fila en su estado de foco/hover: lavado y regla izquierda con el acento. */}
        <div className="relative flex items-center justify-between gap-3 border-y border-border bg-brand-wash py-3 pl-4 pr-2">
          <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-brand" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-foreground">{labels.row}</span>
            <span className="block font-mono text-[0.6875rem] uppercase text-text-2">
              {labels.rowMeta}
            </span>
          </span>
          <Icon name="arrowUpRight" size={16} className="shrink-0 text-brand-text" />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <span
            className={cn(buttonVariants({ variant: 'brand', size: 'sm' }), 'pointer-events-none')}
          >
            {labels.cta}
          </span>
          <span className="text-sm text-brand-text underline decoration-brand-mark underline-offset-4">
            {labels.link}
          </span>
        </div>
      </BrandScope>
    </HudFrame>
  );
}
