'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import {
  ORG_AI_MONTHLY_BUDGET_MAX_USD,
  ORG_INTERVIEWS_PER_DAY_MAX,
  platformQuotaUpdateRequestSchema,
  type OrgQuotas,
  type PlatformOrgDetail,
} from '@hiremind/shared';
import { Button, Notice, TextArea, TextField } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { adminApi } from '@/lib/api/admin';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { useAdminFormat } from './format';

type Field = 'interviewsPerDay' | 'monthlyAiBudgetUsd' | 'reason';

/** Campo vacío = valor de la plataforma (null); si no, número (o NaN para que falle la validación). */
export function quotaValue(raw: string): number | null {
  const text = raw.trim();
  if (text === '') return null;
  const n = Number(text.replace(',', '.'));
  return Number.isFinite(n) ? n : Number.NaN;
}

/**
 * Cuotas de la empresa: entrevistas por día y tope mensual de IA. Cada cambio exige motivo (queda
 * en la bitácora). Se valida con el esquema compartido antes de enviar.
 */
export function QuotaForm({
  orgId,
  quotas,
  onSaved,
}: {
  orgId: string;
  quotas: OrgQuotas;
  onSaved: (detail: PlatformOrgDetail) => void;
}) {
  const t = useTranslations('admin.quotas');
  const f = useAdminFormat();
  const apiErrorText = useApiErrorText();
  const [interviews, setInterviews] = useState(
    quotas.configured.interviewsPerDay === null ? '' : String(quotas.configured.interviewsPerDay),
  );
  const [budget, setBudget] = useState(
    quotas.configured.monthlyAiBudgetUsd === null
      ? ''
      : String(quotas.configured.monthlyAiBudgetUsd),
  );
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [busy, setBusy] = useState(false);
  const [apiError, setApiError] = useState<ApiErrorCode | null>(null);
  const [saved, setSaved] = useState(false);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaved(false);
    setApiError(null);
    const parsed = platformQuotaUpdateRequestSchema.safeParse({
      interviewsPerDay: quotaValue(interviews),
      monthlyAiBudgetUsd: quotaValue(budget),
      reason,
    });
    if (!parsed.success) {
      const next: Partial<Record<Field, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === 'interviewsPerDay') {
          next.interviewsPerDay = t('errors.interviews', { max: ORG_INTERVIEWS_PER_DAY_MAX });
        } else if (key === 'monthlyAiBudgetUsd') {
          next.monthlyAiBudgetUsd = t('errors.budget', { max: ORG_AI_MONTHLY_BUDGET_MAX_USD });
        } else if (key === 'reason') {
          next.reason = t('errors.reason');
        }
      }
      setErrors(next);
      const first = (['interviewsPerDay', 'monthlyAiBudgetUsd', 'reason'] as const).find(
        (k) => next[k],
      );
      if (first) {
        document
          .getElementById(first === 'reason' ? 'admin-quota-reason' : `admin-quota-${first}`)
          ?.focus();
      }
      return;
    }
    setErrors({});
    setBusy(true);
    adminApi
      .updateQuotas(orgId, parsed.data)
      .then((detail) => {
        setBusy(false);
        setReason('');
        setSaved(true);
        onSaved(detail);
      })
      .catch((error: unknown) => {
        setBusy(false);
        setApiError(isApiError(error) ? error.code : 'internal');
      });
  };

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      aria-labelledby="admin-quotas-title"
      data-tour="admin-org-quotas"
      className="space-y-5 border border-border bg-panel p-5"
    >
      <div className="space-y-1">
        <h2 id="admin-quotas-title" className="label-mono text-text-3">
          {t('title')}
        </h2>
        <p className="text-sm text-text-2">{t('lede')}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          id="admin-quota-interviewsPerDay"
          label={t('interviews')}
          inputMode="numeric"
          placeholder={t('default')}
          value={interviews}
          error={errors.interviewsPerDay}
          hint={t('effective', { value: f.int(quotas.effective.interviewsPerDay) })}
          onChange={(event) => {
            setInterviews(event.target.value);
          }}
        />
        <TextField
          id="admin-quota-monthlyAiBudgetUsd"
          label={t('budget')}
          inputMode="decimal"
          placeholder={t('default')}
          value={budget}
          error={errors.monthlyAiBudgetUsd}
          hint={t('effective', { value: f.usd(quotas.effective.monthlyAiBudgetUsd) })}
          onChange={(event) => {
            setBudget(event.target.value);
          }}
        />
      </div>
      <TextArea
        id="admin-quota-reason"
        label={t('reason')}
        rows={2}
        maxLength={500}
        value={reason}
        error={errors.reason}
        hint={t('reasonHint')}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
      <div aria-live="polite">
        {apiError ? <Notice tone="fail">{apiErrorText(apiError)}</Notice> : null}
        {saved ? <Notice tone="pass">{t('saved')}</Notice> : null}
      </div>
      <Button type="submit" loading={busy}>
        {t('submit')}
      </Button>
    </form>
  );
}
