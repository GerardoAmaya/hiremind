'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import {
  COUNTRY_CODES,
  CURRENCY_CODES,
  EMPLOYMENT_TYPES,
  POSTING_LIST_MAX_ITEMS,
  POSTING_LIST_ITEM_MAX,
  WORKPLACE_TYPES,
  countryCodeSchema,
  currencyCodeSchema,
  employmentTypeSchema,
  salaryPeriodSchema,
  type WorkplaceType,
} from '@hiremind/shared';
import {
  Button,
  Checkbox,
  Icon,
  ListInput,
  SegmentedControl,
  SelectField,
  TextField,
} from '@hiremind/ui';
import { countryName } from '@/lib/careers/posting';
import {
  normalizePostingItem,
  type PostingField,
  type PostingForm,
} from '@/lib/hiring/posting-form';

export interface JobPostingFieldsProps {
  readonly idPrefix: string;
  readonly value: PostingForm;
  readonly onChange: (patch: Partial<PostingForm>) => void;
  /** Campos con error (los marca el esquema del paso o la validación de la ficha). */
  readonly errors: Partial<Record<PostingField, boolean>>;
  readonly disabled?: boolean;
  /** Sin título propio cuando el contenedor ya tiene uno (ficha de la vacante). */
  readonly bare?: boolean;
}

type WorkplaceOption = WorkplaceType | 'NONE';
const LISTS = ['responsibilities', 'requirements', 'benefits'] as const;

/**
 * Datos de publicación de una vacante: modalidad, contrato, ubicación (país ISO de lista cerrada y
 * ciudad opcional), rango salarial opcional con "mostrar salario" y listas estructuradas. Se usa en
 * el paso Datos del asistente y al editar la ficha. Todo opcional.
 */
export function JobPostingFields({
  idPrefix,
  value,
  onChange,
  errors,
  disabled = false,
  bare = false,
}: JobPostingFieldsProps) {
  const t = useTranslations('jobPosting');
  const tp = useTranslations('careers.posting');
  const locale = useLocale();
  // Sin título propio (bare) el contenedor tiene un h2: el salario baja un nivel, no dos.
  const SalaryHeading = bare ? 'h3' : 'h4';

  // Países ordenados por su nombre en el idioma de la interfaz.
  const countries = useMemo(
    () =>
      COUNTRY_CODES.map((code) => ({ code, name: countryName(code, locale) })).sort((a, b) =>
        a.name.localeCompare(b.name, locale),
      ),
    [locale],
  );

  const id = (name: string) => `${idPrefix}-${name}`;

  return (
    <div
      role={bare ? undefined : 'group'}
      aria-labelledby={bare ? undefined : id('title')}
      className={bare ? 'space-y-6' : 'space-y-6 border-t border-border pt-6'}
    >
      {bare ? null : (
        <div className="space-y-1">
          <h3 id={id('title')} className="font-condensed text-xl font-medium">
            {t('title')}
          </h3>
          <p className="max-w-2xl text-sm text-text-2">{t('lede')}</p>
        </div>
      )}

      <SegmentedControl<WorkplaceOption>
        name={id('workplace')}
        legend={t('workplace')}
        orientation="grid"
        disabled={disabled}
        value={value.workplaceType ?? 'NONE'}
        onChange={(next) => {
          onChange({ workplaceType: next === 'NONE' ? null : next });
        }}
        options={[
          { value: 'NONE', label: t('notSpecified') },
          ...WORKPLACE_TYPES.map((type) => ({ value: type, label: tp(`workplace.${type}`) })),
        ]}
      />

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
        <SelectField
          id={id('employment')}
          label={t('employment')}
          disabled={disabled}
          value={value.employmentType ?? ''}
          onChange={(event) => {
            const parsed = employmentTypeSchema.safeParse(event.target.value);
            onChange({ employmentType: parsed.success ? parsed.data : null });
          }}
        >
          <option value="">{t('notSpecified')}</option>
          {EMPLOYMENT_TYPES.map((type) => (
            <option key={type} value={type}>
              {tp(`employment.${type}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          id={id('country')}
          data-field="location"
          label={t('country')}
          hint={value.workplaceType === 'REMOTE' ? t('remoteCountryHint') : undefined}
          disabled={disabled}
          value={value.country}
          onChange={(event) => {
            const parsed = countryCodeSchema.safeParse(event.target.value);
            // Sin país no hay ciudad: se limpia para no dejar un valor oculto e inválido.
            onChange(parsed.success ? { country: parsed.data } : { country: '', city: '' });
          }}
        >
          <option value="">{t('noCountry')}</option>
          {countries.map((country) => (
            <option key={country.code} value={country.code}>
              {country.name}
            </option>
          ))}
        </SelectField>
        <TextField
          id={id('city')}
          label={t('city')}
          hint={t('cityHint')}
          value={value.city}
          maxLength={80}
          autoComplete="address-level2"
          disabled={disabled || value.country === ''}
          onChange={(event) => {
            onChange({ city: event.target.value });
          }}
          {...(errors.location
            ? { error: value.country === '' ? t('cityNeedsCountry') : t('cityInvalid') }
            : {})}
        />
      </div>

      <div className="space-y-4 border border-border bg-panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SalaryHeading className="flex items-center gap-2 font-condensed text-lg font-medium">
            <Icon name="salary" className="text-amber-text" />
            {t('salary')}
          </SalaryHeading>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => {
              onChange(
                value.salaryEnabled
                  ? { salaryEnabled: false, showSalary: false }
                  : { salaryEnabled: true },
              );
            }}
          >
            {value.salaryEnabled ? t('salaryRemove') : t('salaryAdd')}
          </Button>
        </div>
        {value.salaryEnabled ? (
          <>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <TextField
                id={id('salary-min')}
                data-field="salary"
                label={t('salaryMin')}
                inputMode="numeric"
                autoComplete="off"
                value={value.salaryMin}
                maxLength={14}
                disabled={disabled}
                onChange={(event) => {
                  onChange({ salaryMin: event.target.value });
                }}
                {...(errors.salary ? { error: t('salaryInvalid') } : {})}
              />
              <TextField
                id={id('salary-max')}
                label={t('salaryMax')}
                inputMode="numeric"
                autoComplete="off"
                value={value.salaryMax}
                maxLength={14}
                disabled={disabled}
                onChange={(event) => {
                  onChange({ salaryMax: event.target.value });
                }}
              />
              <SelectField
                id={id('currency')}
                label={t('currency')}
                value={value.currency}
                disabled={disabled}
                onChange={(event) => {
                  const parsed = currencyCodeSchema.safeParse(event.target.value);
                  if (parsed.success) onChange({ currency: parsed.data });
                }}
              >
                {CURRENCY_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </SelectField>
              <SelectField
                id={id('period')}
                label={t('period')}
                value={value.period}
                disabled={disabled}
                onChange={(event) => {
                  const parsed = salaryPeriodSchema.safeParse(event.target.value);
                  if (parsed.success) onChange({ period: parsed.data });
                }}
              >
                {salaryPeriodSchema.options.map((period) => (
                  <option key={period} value={period}>
                    {t(`periods.${period}`)}
                  </option>
                ))}
              </SelectField>
            </div>
            <Checkbox
              id={id('show-salary')}
              checked={value.showSalary}
              disabled={disabled}
              onChange={(event) => {
                onChange({ showSalary: event.target.checked });
              }}
              label={t('showSalary')}
              detail={t('showSalaryDetail')}
            />
          </>
        ) : null}
      </div>

      <div className="space-y-6">
        {LISTS.map((list) => (
          <div key={list} data-field={list} tabIndex={-1} className="focus:outline-none">
            <ListInput
              id={id(list)}
              label={t(list)}
              values={value[list]}
              max={POSTING_LIST_MAX_ITEMS}
              maxLength={POSTING_LIST_ITEM_MAX}
              disabled={disabled}
              normalize={normalizePostingItem}
              onChange={(items) => {
                onChange({ [list]: items });
              }}
              labels={{
                placeholder: t('listPlaceholder'),
                add: t('listAdd'),
                remove: (item) => t('listRemove', { item }),
                invalid: t('listInvalid'),
                duplicate: t('listDuplicate'),
                full: t('listFull', { max: POSTING_LIST_MAX_ITEMS }),
              }}
              {...(errors[list] ? { error: t('listInvalid') } : {})}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
