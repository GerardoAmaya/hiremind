'use client';

import { useTranslations } from 'next-intl';
import { Fragment, type ReactNode } from 'react';
import type {
  AccountingAnswerKey,
  CandidateAccountingCase,
  GeneratedAccountingCase,
} from '@hiremind/shared';
import { MonoLabel, Notice, RestrictedPanel, Tag } from '@hiremind/ui';
import { FactStrip, SheetTable, TaskBlock, useDay, useMoney, useMonth } from './finance-ui';
import { ProductRubric, StakeholderCard } from './product-case';

/** Lo común entre la vista del reclutador y la del candidato. */
export type AccountingScenarioContent = Omit<CandidateAccountingCase, 'rubric'>;

/**
 * Escenario de contabilidad: contexto, franja (empresa, mes, banco, moneda), stakeholder, catálogo
 * de cuentas, saldos de apertura y la tarea. Las filas del banco y del libro están en el Excel.
 */
export function AccountingScenario({
  content,
  idPrefix = 'acc',
  dense = false,
}: {
  content: AccountingScenarioContent;
  idPrefix?: string;
  dense?: boolean;
}) {
  const t = useTranslations('financeCase');
  const tp = useTranslations('productCase');
  const month = useMonth();
  const { money } = useMoney(content.currency);
  const id = (name: string) => `${idPrefix}-${name}`;
  const accountName = new Map(content.chartOfAccounts.map((a) => [a.code, a.name]));
  return (
    <div className={dense ? 'space-y-8' : 'space-y-10'}>
      <FactStrip
        facts={[
          { key: 'company', label: t('company'), value: content.company.name },
          { key: 'industry', label: t('industry'), value: content.company.industry },
          { key: 'period', label: t('period'), value: month(content.periodMonth) },
          {
            key: 'bank',
            label: t('bank'),
            value: (
              <>
                {content.bank.name}{' '}
                <span className="font-mono text-sm text-text-3">{content.bank.accountLabel}</span>
              </>
            ),
          },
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

      <section aria-labelledby={id('stakeholder')} className="space-y-3">
        <h3 id={id('stakeholder')} className="label-mono text-text-3">
          {tp('stakeholder')}
        </h3>
        <StakeholderCard stakeholder={content.stakeholder} />
      </section>

      <section aria-labelledby={id('chart')} className="space-y-3">
        <h3 id={id('chart')} className="label-mono text-text-3">
          {t('chart')} <span className="text-amber-text">{content.chartOfAccounts.length}</span>
        </h3>
        <SheetTable
          label={t('chart')}
          rows={content.chartOfAccounts}
          rowKey={(row) => row.code}
          columns={[
            {
              key: 'code',
              header: t('cols.code'),
              cell: (row) => <span className="text-amber-text">{row.code}</span>,
              mono: true,
              rowHeader: true,
            },
            { key: 'name', header: t('cols.account'), cell: (row) => row.name },
            {
              key: 'type',
              header: t('cols.type'),
              cell: (row) => (
                <Tag className="h-5 text-[0.625rem]">{t(`accountTypes.${row.type}`)}</Tag>
              ),
            },
          ]}
        />
      </section>

      <section aria-labelledby={id('opening')} className="space-y-3">
        <h3 id={id('opening')} className="label-mono text-text-3">
          {t('opening')}
        </h3>
        <SheetTable
          label={t('opening')}
          rows={content.openingBalances}
          rowKey={(row, i) => `${row.accountCode}-${i}`}
          columns={[
            {
              key: 'account',
              header: t('cols.account'),
              rowHeader: true,
              cell: (row) => (
                <>
                  <span className="mr-2 font-mono text-xs text-amber-text">{row.accountCode}</span>
                  {accountName.get(row.accountCode) ?? ''}
                </>
              ),
            },
            {
              key: 'debit',
              header: t('cols.debit'),
              align: 'right',
              mono: true,
              cell: (row) => (row.side === 'DEBIT' ? money(row.amount) : ''),
            },
            {
              key: 'credit',
              header: t('cols.credit'),
              align: 'right',
              mono: true,
              cell: (row) => (row.side === 'CREDIT' ? money(row.amount) : ''),
            },
          ]}
        />
      </section>

      {!dense ? (
        <section aria-labelledby={id('parties')} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <h3 id={id('parties')} className="sr-only">
            {t('parties')}
          </h3>
          {(['customers', 'suppliers'] as const).map((key) => (
            <div key={key} className="space-y-2">
              <MonoLabel className="block">{t(key)}</MonoLabel>
              <p className="flex flex-wrap gap-1.5">
                {content[key].map((name) => (
                  <Tag key={name}>{name}</Tag>
                ))}
              </p>
            </div>
          ))}
        </section>
      ) : null}

      <TaskBlock id={id('task')} title={tp('task')} task={content.task} />
    </div>
  );
}

/** Tabla Debe/Haber de los asientos de ajuste de la clave, agrupados por asiento con su memo. */
function KeyEntries({
  entries,
  accounts,
  currency,
}: {
  entries: AccountingAnswerKey['adjustingEntries'];
  accounts: GeneratedAccountingCase['chartOfAccounts'];
  currency: string;
}) {
  const t = useTranslations('financeCase');
  const { money } = useMoney(currency);
  const names = new Map(accounts.map((a) => [a.code, a.name]));
  return (
    <div className="overflow-x-auto border border-border bg-inset text-inset-foreground">
      <table aria-label={t('key.entries')} className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="label-mono px-3 py-2 text-left font-normal text-text-3">
              {t('cols.account')}
            </th>
            <th scope="col" className="label-mono px-3 py-2 text-right font-normal text-text-3">
              {t('cols.debit')}
            </th>
            <th scope="col" className="label-mono px-3 py-2 text-right font-normal text-text-3">
              {t('cols.credit')}
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry, n) => (
            <Fragment key={`${entry.errorKey}-${n}`}>
              <tr className="border-t border-border bg-panel/60">
                <th scope="rowgroup" colSpan={3} className="px-3 py-1.5 text-left font-normal">
                  <span className="mr-3 font-mono text-xs text-amber-text">
                    {t('key.entryN', { n: n + 1 })} · {entry.errorKey}
                  </span>
                  <span className="text-xs italic text-text-3">{entry.memo}</span>
                </th>
              </tr>
              {entry.lines.map((line, i) => (
                <tr key={i} className="border-t border-border/50">
                  <td className={line.credit > 0 ? 'py-1.5 pl-10 pr-3' : 'px-3 py-1.5'}>
                    <span className="mr-2 font-mono text-xs text-amber-text">{line.account}</span>
                    {names.get(line.account) ?? ''}
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono tabular-nums">
                    {line.debit > 0 ? money(line.debit) : ''}
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono tabular-nums">
                    {line.credit > 0 ? money(line.credit) : ''}
                  </td>
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Vista del reclutador (contabilidad): el escenario, el Excel, los errores sembrados y la clave
 * (partidas de conciliación y asientos de ajuste en Debe/Haber), y la rúbrica de la nota NIIF.
 */
export function AccountingReview({
  view,
  download,
}: {
  view: {
    case: GeneratedAccountingCase;
    key: AccountingAnswerKey | null;
    workbookAvailable: boolean;
  };
  download: ReactNode;
}) {
  const t = useTranslations('financeCase');
  const day = useDay();
  const scenario = view.case;
  const { money } = useMoney(scenario.currency);
  const key = view.key;
  return (
    <div className="space-y-8">
      {download}
      <AccountingScenario content={scenario} idPrefix="review-acc" />

      <RestrictedPanel
        id="accounting-errors"
        title={t('seededErrors', { n: scenario.seededErrors.length })}
        badge={t('recruiterOnly')}
        note={t('seededErrorsNote')}
      >
        <SheetTable
          label={t('seededErrors', { n: scenario.seededErrors.length })}
          rows={scenario.seededErrors}
          rowKey={(row) => row.key}
          columns={[
            {
              key: 'key',
              header: t('cols.key'),
              rowHeader: true,
              mono: true,
              cell: (row) => <span className="text-amber-text">{row.key}</span>,
            },
            { key: 'type', header: t('cols.type'), cell: (row) => t(`errorTypes.${row.type}`) },
            { key: 'date', header: t('cols.date'), mono: true, cell: (row) => day(row.date) },
            { key: 'description', header: t('cols.description'), cell: (row) => row.description },
            {
              key: 'amount',
              header: t('cols.amount'),
              align: 'right',
              mono: true,
              cell: (row) => money(row.amount),
            },
          ]}
        />
      </RestrictedPanel>

      <RestrictedPanel
        id="accounting-key"
        title={t('key.title')}
        badge={t('recruiterOnly')}
        note={t('key.note')}
      >
        {key ? (
          <div className="space-y-6">
            <dl className="grid grid-cols-2 gap-px border border-border bg-border sm:grid-cols-4">
              {(
                [
                  ['bankClosing', money(key.bankClosingBalance)],
                  ['bookClosing', money(key.bookClosingBalance)],
                  ['adjusted', money(key.adjustedBalance)],
                  ['lines', t('key.linesValue', { bank: key.bankLines, book: key.bookLines })],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="space-y-1 bg-panel px-3 py-2.5">
                  <dt className="label-mono text-text-3">{t(`key.${k}`)}</dt>
                  <dd className="text-right font-mono tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="space-y-2">
              <MonoLabel className="block">{t('key.reconciliation')}</MonoLabel>
              <SheetTable
                label={t('key.reconciliation')}
                rows={key.reconciliationItems}
                rowKey={(row, i) => `${row.errorKey}-${i}`}
                columns={[
                  {
                    key: 'error',
                    header: t('cols.key'),
                    rowHeader: true,
                    mono: true,
                    cell: (row) => <span className="text-amber-text">{row.errorKey}</span>,
                  },
                  {
                    key: 'kind',
                    header: t('cols.type'),
                    cell: (row) => t(`errorTypes.${row.kind}`),
                  },
                  {
                    key: 'side',
                    header: t('cols.side'),
                    cell: (row) => (
                      <Tag className="h-5 text-[0.625rem]">{t(`sides.${row.side}`)}</Tag>
                    ),
                  },
                  {
                    key: 'ref',
                    header: t('cols.ref'),
                    mono: true,
                    cell: (row) => (
                      <>
                        {row.transactionRef}
                        {row.acceptedRefs.length > 0 ? (
                          <span className="block text-xs text-text-3">
                            {t('key.alsoAccepted', { refs: row.acceptedRefs.join(', ') })}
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
            <div className="space-y-2">
              <MonoLabel className="block">{t('key.entries')}</MonoLabel>
              <KeyEntries
                entries={key.adjustingEntries}
                accounts={scenario.chartOfAccounts}
                currency={scenario.currency}
              />
            </div>
          </div>
        ) : (
          <Notice tone="warn">{t('key.unavailable')}</Notice>
        )}
      </RestrictedPanel>

      <div className="space-y-2">
        <p className="text-xs text-text-3">{t('noteRubricLede')}</p>
        <ProductRubric rubric={scenario.rubric} expectedInsights={scenario.expectedInsights} />
      </div>
    </div>
  );
}
