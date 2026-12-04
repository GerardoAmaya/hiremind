'use client';

import { useTranslations } from 'next-intl';
import type { AccountingCaseAnswersDraft, AuditCaseAnswersDraft } from '@hiremind/shared';
import { MonoLabel, Tag } from '@hiremind/ui';
import { SheetTable, useMoney } from '@/features/challenge/finance-ui';
import { FINDING_FIELDS } from '@/lib/case/case';

/** Respuestas de contabilidad en solo lectura (tras entregar). */
export function AccountingSummary({
  draft,
  currency,
}: {
  draft: AccountingCaseAnswersDraft;
  currency?: string | undefined;
}) {
  const t = useTranslations('caseRound.accounting');
  const tf = useTranslations('financeCase');
  const { plain } = useMoney(currency);
  const amount = (n: number | undefined) => (n ? plain(n) : '');
  return (
    <div className="space-y-8">
      <section className="space-y-2">
        <MonoLabel className="block">{t('reconciliation')}</MonoLabel>
        <SheetTable
          label={t('reconciliation')}
          rows={draft.reconciliationItems ?? []}
          rowKey={(_, i) => String(i)}
          columns={[
            {
              key: 'ref',
              header: t('cols.ref'),
              mono: true,
              rowHeader: true,
              cell: (r) => r.transactionRef,
            },
            {
              key: 'kind',
              header: t('cols.kind'),
              cell: (r) => (r.kind ? tf(`errorTypes.${r.kind}`) : ''),
            },
            {
              key: 'amount',
              header: t('cols.amount'),
              align: 'right',
              mono: true,
              cell: (r) => amount(r.amount),
            },
          ]}
        />
      </section>
      <section className="space-y-2">
        <MonoLabel className="block">{t('entries')}</MonoLabel>
        <SheetTable
          label={t('entries')}
          rows={draft.adjustingEntries ?? []}
          rowKey={(_, i) => String(i)}
          columns={[
            { key: 'account', header: t('cols.account'), rowHeader: true, cell: (r) => r.account },
            {
              key: 'debit',
              header: t('cols.debit'),
              align: 'right',
              mono: true,
              cell: (r) => amount(r.debit),
            },
            {
              key: 'credit',
              header: t('cols.credit'),
              align: 'right',
              mono: true,
              cell: (r) => amount(r.credit),
            },
            { key: 'memo', header: t('cols.memo'), cell: (r) => r.memo ?? '' },
          ]}
        />
      </section>
      <section className="space-y-2">
        <MonoLabel className="block">{t('note')}</MonoLabel>
        <p className="whitespace-pre-wrap border-l-2 border-amber pl-4 text-text-2">
          {draft.note ?? ''}
        </p>
      </section>
    </div>
  );
}

/** Respuestas de auditoría en solo lectura (tras entregar). */
export function AuditSummary({ draft }: { draft: AuditCaseAnswersDraft }) {
  const t = useTranslations('caseRound.audit');
  const tf = useTranslations('financeCase');
  const sample = draft.sample ?? {};
  const riskTone = { HIGH: 'fail', MEDIUM: 'amber', LOW: 'neutral' } as const;
  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <MonoLabel className="block">{t('sample')}</MonoLabel>
        <p className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-text-2">
          <span>
            {t('method')}: {sample.method ? t(`methods.${sample.method}`) : '—'}
          </span>
          <span>
            {t('size')}: <span className="font-mono tabular-nums">{sample.size ?? 0}</span>
          </span>
        </p>
        <p className="whitespace-pre-wrap text-sm text-text-2">{sample.justification ?? ''}</p>
        <p className="flex flex-wrap gap-1.5">
          {(sample.transactionRefs ?? []).map((ref) => (
            <Tag key={ref} tone="candidate">
              {ref}
            </Tag>
          ))}
        </p>
      </section>
      <section className="space-y-2">
        <MonoLabel className="block">{t('exceptions')}</MonoLabel>
        <SheetTable
          label={t('exceptions')}
          rows={draft.exceptions ?? []}
          rowKey={(_, i) => String(i)}
          columns={[
            {
              key: 'ref',
              header: t('cols.ref'),
              mono: true,
              rowHeader: true,
              cell: (r) => r.transactionRef,
            },
            {
              key: 'type',
              header: t('cols.deviation'),
              cell: (r) => (r.deviationType ? tf(`deviationTypes.${r.deviationType}`) : ''),
            },
          ]}
        />
      </section>
      <section className="space-y-3">
        <MonoLabel className="block">{t('findings')}</MonoLabel>
        <ol className="space-y-3">
          {(draft.findings ?? []).map((finding, index) => (
            <li key={index} className="space-y-2 border border-border bg-panel p-4">
              <p className="flex items-center justify-between gap-2">
                <span className="font-mono text-amber-text">H{index + 1}</span>
                {finding.risk ? (
                  <Tag tone={riskTone[finding.risk]}>{t(`risks.${finding.risk}`)}</Tag>
                ) : null}
              </p>
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {FINDING_FIELDS.map((field) => (
                  <div key={field} className="space-y-0.5">
                    <dt className="label-mono text-text-3">{t(`fields.${field}`)}</dt>
                    <dd className="whitespace-pre-wrap text-sm text-text-2">
                      {finding[field] ?? ''}
                    </dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
