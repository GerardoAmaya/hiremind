'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { AuditAnswerKey, CandidateAuditCase, GeneratedAuditCase } from '@hiremind/shared';
import { MonoLabel, Notice, RestrictedPanel, Tag } from '@hiremind/ui';
import { FactStrip, SheetTable, TaskBlock, useDay, useMoney } from './finance-ui';
import { ProductRubric, StakeholderCard } from './product-case';

export type AuditScenarioContent = Omit<CandidateAuditCase, 'rubric'>;

/**
 * Escenario de auditoría: franja (empresa, periodo, proceso), contexto, narrativa del proceso, RCM
 * (riesgo, control, dueño, frecuencia), política de aprobación, usuarios y proveedores, y la tarea.
 * Las transacciones (FAC-0001...) están en el Excel.
 */
export function AuditScenario({
  content,
  idPrefix = 'aud',
  dense = false,
}: {
  content: AuditScenarioContent;
  idPrefix?: string;
  dense?: boolean;
}) {
  const t = useTranslations('financeCase');
  const tp = useTranslations('productCase');
  const day = useDay();
  const { money } = useMoney(content.currency);
  const id = (name: string) => `${idPrefix}-${name}`;
  const policy = content.approvalPolicy;
  return (
    <div className={dense ? 'space-y-8' : 'space-y-10'}>
      <FactStrip
        facts={[
          { key: 'company', label: t('company'), value: content.company.name },
          { key: 'industry', label: t('industry'), value: content.company.industry },
          {
            key: 'period',
            label: t('period'),
            value: `${day(content.periodStart)} – ${day(content.periodEnd)}`,
            mono: true,
          },
          { key: 'process', label: t('process'), value: t(`processes.${content.process}`) },
          { key: 'currency', label: t('currency'), value: content.currency, mono: true },
        ]}
      />

      <section aria-labelledby={id('context')} className="space-y-3">
        <h3 id={id('context')} className="label-mono text-text-3">
          {tp('context')}
        </h3>
        <p className="max-w-prose whitespace-pre-wrap border-l-2 border-amber pl-4 leading-7 text-text-2">
          {content.businessContext}
        </p>
      </section>

      <section aria-labelledby={id('narrative')} className="space-y-3">
        <h3 id={id('narrative')} className="label-mono text-text-3">
          {t('narrative')}
        </h3>
        <p className="max-w-prose whitespace-pre-wrap leading-7 text-text-2">
          {content.processNarrative}
        </p>
      </section>

      <section aria-labelledby={id('rcm')} className="space-y-3">
        <h3 id={id('rcm')} className="label-mono text-text-3">
          {t('rcm')} <span className="text-amber-text">{content.rcm.length}</span>
        </h3>
        {dense ? (
          // Columna estrecha: una ficha por control en vez de una tabla de 5 columnas.
          <ol className="divide-y divide-border border border-border bg-panel">
            {content.rcm.map((row) => (
              <li key={row.controlId} className="space-y-2 px-4 py-3">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-amber-text">{row.controlId}</span>
                  <Tag className="h-5 text-[0.625rem]">{t(`frequencies.${row.frequency}`)}</Tag>
                  <Tag className="h-5 text-[0.625rem]">{t(`controlTypes.${row.type}`)}</Tag>
                  <span className="text-xs text-text-3">{row.owner}</span>
                </p>
                <p className="text-sm text-text-2">
                  <span className="label-mono mr-2 text-fail">{t('cols.risk')}</span>
                  {row.risk}
                </p>
                <p className="text-sm text-foreground">
                  <span className="label-mono mr-2 text-pass">{t('cols.control')}</span>
                  {row.control}
                </p>
              </li>
            ))}
          </ol>
        ) : (
          <SheetTable
            label={t('rcm')}
            rows={content.rcm}
            rowKey={(row) => row.controlId}
            columns={[
              {
                key: 'id',
                header: t('cols.controlId'),
                rowHeader: true,
                mono: true,
                cell: (row) => <span className="text-amber-text">{row.controlId}</span>,
              },
              { key: 'risk', header: t('cols.risk'), cell: (row) => row.risk },
              { key: 'control', header: t('cols.control'), cell: (row) => row.control },
              { key: 'owner', header: t('cols.owner'), cell: (row) => row.owner },
              {
                key: 'frequency',
                header: t('cols.frequency'),
                cell: (row) => (
                  <span className="space-y-1">
                    <span className="block">{t(`frequencies.${row.frequency}`)}</span>
                    <span className="block text-xs text-text-3">
                      {t(`controlTypes.${row.type}`)} · {t(`natures.${row.nature}`)}
                    </span>
                  </span>
                ),
              },
            ]}
          />
        )}
      </section>

      <section aria-labelledby={id('policy')} className="space-y-3">
        <h3 id={id('policy')} className="label-mono text-text-3">
          {t('policy')}
        </h3>
        <div className="space-y-3 border border-border bg-panel p-4">
          <p className="flex flex-wrap items-baseline justify-between gap-2 text-sm text-text-2">
            {t('poRequiredAbove')}
            <span className="font-mono text-base tabular-nums text-foreground">
              {money(policy.poRequiredAbove)}
            </span>
          </p>
          <SheetTable
            label={t('tiers')}
            rows={policy.tiers}
            rowKey={(row, i) => `${row.upTo}-${i}`}
            columns={[
              {
                key: 'role',
                header: t('cols.approver'),
                rowHeader: true,
                cell: (r) => r.approverRole,
              },
              {
                key: 'upTo',
                header: t('cols.upTo'),
                align: 'right',
                mono: true,
                cell: (r) => money(r.upTo),
              },
            ]}
          />
          {policy.notes.length > 0 ? (
            <ul className="space-y-1">
              {policy.notes.map((note, i) => (
                <li key={i} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-2 text-sm">
                  <span aria-hidden className="font-mono text-amber-text">
                    !
                  </span>
                  <span className="text-text-2">{note}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </section>

      <section aria-labelledby={id('users')} className="space-y-3">
        <h3 id={id('users')} className="label-mono text-text-3">
          {t('users')}
        </h3>
        <SheetTable
          label={t('users')}
          rows={content.users}
          rowKey={(row) => row.userId}
          columns={[
            {
              key: 'id',
              header: t('cols.userId'),
              rowHeader: true,
              mono: true,
              cell: (r) => <span className="text-amber-text">{r.userId}</span>,
            },
            { key: 'name', header: t('cols.name'), cell: (r) => r.name },
            { key: 'role', header: t('cols.role'), cell: (r) => t(`userRoles.${r.role}`) },
            {
              key: 'limit',
              header: t('cols.limit'),
              align: 'right',
              mono: true,
              cell: (r) => (r.approvalLimit > 0 ? money(r.approvalLimit) : '—'),
            },
          ]}
        />
      </section>

      <details className="group border border-border bg-panel">
        <summary className="label-mono flex cursor-pointer items-center justify-between px-4 py-3 text-text-3 hover:text-foreground">
          <span>
            {t('vendors')} <span className="text-amber-text">{content.vendors.length}</span>
          </span>
          <span aria-hidden className="transition-transform group-open:rotate-90">
            ▸
          </span>
        </summary>
        <div className="border-t border-border p-3">
          <SheetTable
            label={t('vendors')}
            rows={content.vendors}
            rowKey={(row) => row.vendorId}
            columns={[
              {
                key: 'id',
                header: t('cols.vendorId'),
                rowHeader: true,
                mono: true,
                cell: (r) => <span className="text-amber-text">{r.vendorId}</span>,
              },
              { key: 'name', header: t('cols.name'), cell: (r) => r.name },
              { key: 'category', header: t('cols.category'), cell: (r) => r.category },
              {
                key: 'terms',
                header: t('cols.terms'),
                align: 'right',
                mono: true,
                cell: (r) => t('days', { n: r.paymentTermsDays }),
              },
            ]}
          />
        </div>
      </details>

      <section aria-labelledby={id('stakeholder')} className="space-y-3">
        <h3 id={id('stakeholder')} className="label-mono text-text-3">
          {tp('stakeholder')}
        </h3>
        <StakeholderCard stakeholder={content.stakeholder} />
      </section>

      <TaskBlock id={id('task')} title={tp('task')} task={content.task} />
    </div>
  );
}

/** Vista del reclutador (auditoría): escenario, desviaciones sembradas, clave y rúbrica. */
export function AuditReview({
  view,
  download,
}: {
  view: { case: GeneratedAuditCase; key: AuditAnswerKey | null; workbookAvailable: boolean };
  download: ReactNode;
}) {
  const t = useTranslations('financeCase');
  const scenario = view.case;
  const { money } = useMoney(scenario.currency);
  const key = view.key;
  return (
    <div className="space-y-8">
      {download}
      <AuditScenario content={scenario} idPrefix="review-aud" />

      <RestrictedPanel
        id="audit-deviations"
        title={t('seededDeviations', { n: scenario.seededDeviations.length })}
        badge={t('recruiterOnly')}
        note={t('seededDeviationsNote')}
      >
        <SheetTable
          label={t('seededDeviations', { n: scenario.seededDeviations.length })}
          rows={scenario.seededDeviations}
          rowKey={(row) => row.key}
          columns={[
            {
              key: 'key',
              header: t('cols.key'),
              rowHeader: true,
              mono: true,
              cell: (row) => <span className="text-amber-text">{row.key}</span>,
            },
            { key: 'type', header: t('cols.type'), cell: (row) => t(`deviationTypes.${row.type}`) },
            {
              key: 'control',
              header: t('cols.controlId'),
              mono: true,
              cell: (row) => row.controlId,
            },
            { key: 'description', header: t('cols.description'), cell: (row) => row.description },
          ]}
        />
      </RestrictedPanel>

      <RestrictedPanel
        id="audit-key"
        title={t('key.title')}
        badge={t('recruiterOnly')}
        note={t('key.auditNote')}
      >
        {key ? (
          <div className="space-y-3">
            <p className="font-mono text-xs text-text-3">
              {t('key.transactions', { n: key.transactionCount })}
            </p>
            <SheetTable
              label={t('key.deviations')}
              rows={key.deviations}
              rowKey={(row, i) => `${row.deviationKey}-${i}`}
              columns={[
                {
                  key: 'key',
                  header: t('cols.key'),
                  rowHeader: true,
                  mono: true,
                  cell: (row) => <span className="text-amber-text">{row.deviationKey}</span>,
                },
                {
                  key: 'type',
                  header: t('cols.type'),
                  cell: (row) => t(`deviationTypes.${row.type}`),
                },
                {
                  key: 'control',
                  header: t('cols.controlId'),
                  mono: true,
                  cell: (r) => r.controlId,
                },
                {
                  key: 'ref',
                  header: t('cols.ref'),
                  mono: true,
                  cell: (row) => (
                    <>
                      {row.transactionRef}
                      {row.acceptedRefs.filter((r) => r !== row.transactionRef).length > 0 ? (
                        <span className="block text-xs text-text-3">
                          {t('key.alsoAccepted', {
                            refs: row.acceptedRefs
                              .filter((r) => r !== row.transactionRef)
                              .join(', '),
                          })}
                        </span>
                      ) : null}
                    </>
                  ),
                },
                {
                  key: 'amount',
                  header: t('cols.amount'),
                  align: 'right',
                  mono: true,
                  cell: (row) => money(row.amount),
                },
              ]}
            />
          </div>
        ) : (
          <Notice tone="warn">{t('key.unavailable')}</Notice>
        )}
      </RestrictedPanel>

      <div className="space-y-2">
        <MonoLabel className="block">{t('findingsRubricLede')}</MonoLabel>
        <ProductRubric rubric={scenario.rubric} expectedInsights={scenario.expectedInsights} />
      </div>
    </div>
  );
}
