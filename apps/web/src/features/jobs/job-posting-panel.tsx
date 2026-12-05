'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Job } from '@hiremind/shared';
import { Button, MetaChip, Notice } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { hiringApi } from '@/lib/api/hiring';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { formatLocation, formatSalaryRange } from '@/lib/careers/posting';
import { WORKPLACE_ICON } from '@/lib/careers/filters';
import {
  postingFieldOf,
  postingFormFromJob,
  postingPatch,
  postingProblems,
  type PostingField,
  type PostingForm,
} from '@/lib/hiring/posting-form';
import { JobPostingFields } from './job-posting-fields';

const LISTS = ['responsibilities', 'requirements', 'benefits'] as const;
// Puntos de cada lista que se ven en la lectura (el resto, como "+N más").
const PREVIEW_ITEMS = 3;

/**
 * Ficha de la vacante → datos de publicación: lectura (modalidad, contrato, ubicación, salario y
 * listas) y edición en el sitio. Solo se envían los campos de publicación (PATCH parcial).
 */
export function JobPostingPanel({
  orgId,
  job,
  onUpdated,
}: {
  orgId: string;
  job: Job;
  onUpdated: (job: Job) => void;
}) {
  const t = useTranslations('jobPosting');
  const tp = useTranslations('careers.posting');
  const locale = useLocale();
  const apiErrorText = useApiErrorText();
  const [form, setForm] = useState<PostingForm | null>(null);
  const [problems, setProblems] = useState<Partial<Record<PostingField, true>>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiErrorCode | null>(null);
  const [saved, setSaved] = useState(false);

  const focusTitle = () => {
    requestAnimationFrame(() => document.getElementById('job-posting-title')?.focus());
  };

  const startEdit = () => {
    setForm(postingFormFromJob(job));
    setProblems({});
    setError(null);
    setSaved(false);
    focusTitle();
  };

  const patch = (next: Partial<PostingForm>) => {
    setForm((current) => (current ? { ...current, ...next } : current));
    setProblems((current) => {
      const copy = { ...current };
      for (const key of Object.keys(next)) {
        const field = postingFieldOf(key);
        if (field === 'location' || field === 'salary') delete copy[field];
      }
      return copy;
    });
  };

  const save = async () => {
    if (!form) return;
    const found = postingProblems(form);
    const body = postingPatch(form);
    if (Object.keys(found).length > 0 || body === null) {
      setProblems(Object.keys(found).length > 0 ? found : { salary: true });
      const first = Object.keys(found)[0] ?? 'salary';
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>(`#job-posting-panel [data-field="${first}"]`)?.focus();
      });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await hiringApi.updateJob(orgId, job.id, body);
      onUpdated(updated);
      setForm(null);
      setSaved(true);
      focusTitle();
    } catch (e) {
      setError(isApiError(e) ? e.code : 'internal');
    } finally {
      setSaving(false);
    }
  };

  const location = formatLocation(job.location, locale);
  const empty =
    job.workplaceType === null &&
    job.employmentType === null &&
    location === null &&
    job.salary === null &&
    LISTS.every((list) => job[list].length === 0);

  return (
    <section id="job-posting-panel" aria-labelledby="job-posting-title" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="job-posting-title"
          tabIndex={-1}
          className="label-mono text-text-3 focus:outline-none"
        >
          {t('title')}
        </h2>
        {form ? null : (
          <Button variant="outline" size="sm" onClick={startEdit}>
            {t('edit')}
          </Button>
        )}
      </div>

      {form ? (
        <div className="space-y-5 border border-border bg-panel p-4 sm:p-5">
          <p className="max-w-2xl text-sm text-text-2">{t('lede')}</p>
          <JobPostingFields
            idPrefix="job-posting-edit"
            bare
            value={form}
            onChange={patch}
            errors={{ location: problems.location === true, salary: problems.salary === true }}
            disabled={saving}
          />
          <div className="flex flex-wrap gap-3 border-t border-border pt-4">
            <Button onClick={() => void save()} loading={saving}>
              {t('save')}
            </Button>
            <Button
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setForm(null);
                focusTitle();
              }}
            >
              {t('cancel')}
            </Button>
          </div>
        </div>
      ) : empty ? (
        <p className="border border-dashed border-border px-4 py-5 text-sm text-text-2">
          {t('empty')}
        </p>
      ) : (
        <div className="space-y-4 border border-border bg-panel p-4 sm:p-5">
          <ul aria-label={t('title')} className="flex flex-wrap gap-2">
            {job.workplaceType ? (
              <li>
                <MetaChip icon={WORKPLACE_ICON[job.workplaceType]} label={tp('workplaceLabel')}>
                  {tp(`workplace.${job.workplaceType}`)}
                </MetaChip>
              </li>
            ) : null}
            {job.employmentType ? (
              <li>
                <MetaChip icon="briefcase" label={tp('employmentLabel')}>
                  {tp(`employment.${job.employmentType}`)}
                </MetaChip>
              </li>
            ) : null}
            {location ? (
              <li>
                <MetaChip icon="mapPin" label={tp('locationLabel')}>
                  {location}
                </MetaChip>
              </li>
            ) : null}
          </ul>
          {job.salary ? (
            <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="label-mono text-text-3">{t('salary')}</span>
              <span className="font-mono text-sm tabular-nums text-foreground">
                {formatSalaryRange(job.salary, locale)} {tp(`period.${job.salary.period}`)}
              </span>
              <span className="text-xs text-text-3">
                {job.showSalary ? t('salaryShown') : t('salaryHidden')}
              </span>
            </p>
          ) : null}
          {/* Lo mismo que lee el candidato en "Qué harás / Qué buscamos / Qué ofrecemos": los
              primeros puntos de cada lista, sin abrir la edición. */}
          <dl className="grid grid-cols-1 gap-px border border-border bg-border sm:grid-cols-3">
            {LISTS.map((list) => {
              const items = job[list];
              const hidden = items.length - PREVIEW_ITEMS;
              return (
                <div key={list} className="min-w-0 space-y-2 bg-panel px-4 py-3">
                  <dt className="flex items-baseline justify-between gap-2">
                    <span className="label-mono text-text-3">{t(list)}</span>
                    <span className="font-mono text-xs tabular-nums text-text-3">
                      {t('items', { count: items.length })}
                    </span>
                  </dt>
                  {items.length > 0 ? (
                    <dd>
                      <ul className="space-y-1.5 text-sm leading-snug text-text-2">
                        {items.slice(0, PREVIEW_ITEMS).map((item, index) => (
                          <li key={index} className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-2">
                            <span aria-hidden className="mt-[0.6em] h-px w-3 bg-amber-mark" />
                            <span className="line-clamp-2 break-words">{item}</span>
                          </li>
                        ))}
                      </ul>
                      {hidden > 0 ? (
                        <p className="mt-1.5 pl-5 font-mono text-xs text-text-3">
                          {t('moreItems', { count: hidden })}
                        </p>
                      ) : null}
                    </dd>
                  ) : null}
                </div>
              );
            })}
          </dl>
        </div>
      )}

      <div aria-live="polite">
        {error ? <Notice tone="fail">{apiErrorText(error)}</Notice> : null}
        {saved ? <Notice tone="pass">{t('saved')}</Notice> : null}
      </div>
    </section>
  );
}
