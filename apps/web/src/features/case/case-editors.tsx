'use client';

import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import type { CandidateAccountingCase } from '@hiremind/shared';
import {
  BalanceCheck,
  Button,
  GridEditor,
  ReorderControls,
  SegmentedControl,
  SelectField,
  TextArea,
  TextField,
  TokenInput,
  type GridColumn,
  type GridEditorLabels,
} from '@hiremind/ui';
import {
  ACCOUNTING_ERROR_TYPES,
  ACCOUNTING_REF_PREFIXES,
  AUDIT_DEVIATION_TYPES,
  AUDIT_REF_PREFIXES,
  AUDIT_RISKS,
  AUDIT_SAMPLE_METHODS,
  CASE_LIMITS,
  cellAmount,
  emptyEntryRow,
  emptyExceptionRow,
  emptyFinding,
  emptyReconRow,
  entryTotals,
  FINDING_FIELDS,
  groupEntries,
  matchOption,
  normalizeRef,
  refCell,
  type AccountingEditor,
  type AuditEditor,
  type AuditRisk,
  type AuditSampleMethod,
  type EntryGroup,
} from '@/lib/case/case';
import type { DeliverableErrors } from '@/lib/deliverable/deliverable';
import { moveRow } from '@/lib/deliverable/hr';
import { useMoney } from '@/features/challenge/finance-ui';
import { useIssueText } from '@/features/deliverable/deliverable-editor';

/** id de un campo del caso para una clave de error (`sample.size` -> `f-sample-size`). */
export const caseFieldId = (key: string) => `f-${key.replace(/\./g, '-')}`;

/** Errores de una tabla (`adjustingEntries.2.debit` -> `2.debit`) ya traducidos para GridEditor. */
function gridErrors(
  errors: DeliverableErrors,
  table: string,
  issue: ReturnType<typeof useIssueText>,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  const prefix = `${table}.`;
  for (const [key, value] of Object.entries(errors)) {
    if (key.startsWith(prefix)) out[key.slice(prefix.length)] = issue(value);
  }
  return out;
}

export function useGridLabels(): GridEditorLabels {
  const t = useTranslations('caseRound.grid');
  return {
    addRow: t('addRow'),
    actions: t('actions'),
    deleteRow: (n) => t('deleteRow', { n }),
    cell: (column, n) => t('cell', { column, n }),
    empty: t('empty'),
    pasted: (n) => t('pasted', { n }),
    truncated: (max) => t('truncated', { max }),
    rowAdded: (n) => t('rowAdded', { n }),
    rowDeleted: (n) => t('rowDeleted', { n }),
    shortcuts: { next: t('next'), insert: t('insert'), delete: t('delete') },
  };
}

function SectionTitle({
  id,
  n,
  title,
  aside,
}: {
  id: string;
  n: string;
  title: string;
  aside?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id={id} tabIndex={-1} className="label-mono text-text-3 focus:outline-none">
        <span className="mr-2 text-amber-text">{n}</span>
        {title}
      </h2>
      {aside}
    </div>
  );
}

function SectionError({ message }: { message: string | undefined }) {
  if (!message) return null;
  return (
    <p className="font-mono text-xs text-fail">
      <span className="mr-2 font-medium">ERR</span>
      {message}
    </p>
  );
}

function PasteTip() {
  const t = useTranslations('caseRound');
  return (
    <p className="flex items-start gap-2 border-l-2 border-candidate/60 pl-3 text-xs text-text-2">
      <span aria-hidden className="font-mono text-candidate">
        ⇥
      </span>
      {t('pasteTip')}
    </p>
  );
}

// ---------------------------------------------------------------------------------------------
// Contabilidad
// ---------------------------------------------------------------------------------------------

/**
 * Respuestas de contabilidad: partidas de conciliación, asientos de ajuste con el cuadre Debe/Haber
 * en vivo (por asiento y total) y la nota NIIF.
 */
export function AccountingAnswers({
  state,
  onChange,
  errors,
  scenario,
  readOnly,
}: {
  state: AccountingEditor;
  onChange: (next: AccountingEditor) => void;
  errors: DeliverableErrors;
  scenario: CandidateAccountingCase;
  readOnly: boolean;
}) {
  const t = useTranslations('caseRound.accounting');
  const tf = useTranslations('financeCase');
  const tb = useTranslations('caseRound.balance');
  const issue = useIssueText();
  const labels = useGridLabels();
  const { plain } = useMoney(scenario.currency);
  const errorTypeLabel = (v: (typeof ACCOUNTING_ERROR_TYPES)[number]) => tf(`errorTypes.${v}`);

  const reconColumns: GridColumn[] = [
    {
      key: 'transactionRef',
      header: t('cols.ref'),
      placeholder: 'BK-0001',
      maxLength: 20,
      width: 'w-36',
      parsePaste: (raw) => refCell(raw, ACCOUNTING_REF_PREFIXES),
    },
    {
      key: 'kind',
      header: t('cols.kind'),
      kind: 'select',
      options: ACCOUNTING_ERROR_TYPES.map((value) => ({ value, label: errorTypeLabel(value) })),
      parsePaste: (raw) => matchOption(ACCOUNTING_ERROR_TYPES, errorTypeLabel, raw),
    },
    { key: 'amount', header: t('cols.amount'), kind: 'number', placeholder: '0.00', width: 'w-40' },
  ];

  const entryColumns: GridColumn[] = [
    {
      key: 'account',
      header: t('cols.account'),
      placeholder: scenario.chartOfAccounts[0]?.code ?? '1105',
      maxLength: 120,
      suggestions: scenario.chartOfAccounts.map((a) => `${a.code} ${a.name}`),
    },
    { key: 'debit', header: t('cols.debit'), kind: 'number', placeholder: '0.00', width: 'w-32' },
    { key: 'credit', header: t('cols.credit'), kind: 'number', placeholder: '0.00', width: 'w-32' },
    { key: 'memo', header: t('cols.memo'), maxLength: 300 },
  ];

  const groups = groupEntries(state.adjustingEntries);
  const groupOf = new Map<number, EntryGroup>();
  for (const group of groups) for (const row of group.rows) groupOf.set(row, group);
  const totals = entryTotals(state.adjustingEntries);
  const reconTotal = state.reconciliationItems.reduce(
    (sum, row) => sum + cellAmount(row.amount),
    0,
  );
  const balanceLabels = {
    debit: tb('debit'),
    credit: tb('credit'),
    balanced: tb('balanced'),
    unbalanced: (difference: string) => tb('unbalanced', { difference }),
  };

  return (
    <fieldset disabled={readOnly} className="min-w-0 space-y-10 disabled:opacity-90">
      <legend className="sr-only">{t('legend')}</legend>
      <PasteTip />

      <section aria-labelledby={caseFieldId('reconciliationItems')} className="space-y-3">
        <SectionTitle
          id={caseFieldId('reconciliationItems')}
          n="01"
          title={t('reconciliation')}
          aside={<p className="text-xs text-text-3">{t('reconciliationHint')}</p>}
        />
        <SectionError message={issue(errors.reconciliationItems)} />
        <GridEditor
          id={caseFieldId('reconciliationItems')}
          label={t('reconciliation')}
          columns={reconColumns}
          rows={state.reconciliationItems}
          onChange={(rows) => {
            onChange({ ...state, reconciliationItems: rows });
          }}
          createRow={emptyReconRow}
          maxRows={CASE_LIMITS.reconciliationItems}
          disabled={readOnly}
          errors={gridErrors(errors, 'reconciliationItems', issue)}
          footer={{ label: 'Σ', cells: { amount: plain(reconTotal) } }}
          labels={labels}
        />
      </section>

      <section aria-labelledby={caseFieldId('adjustingEntries')} className="space-y-3">
        <SectionTitle
          id={caseFieldId('adjustingEntries')}
          n="02"
          title={t('entries')}
          aside={<p className="text-xs text-text-3">{t('entriesHint')}</p>}
        />
        <SectionError message={issue(errors.adjustingEntries)} />
        <GridEditor
          id={caseFieldId('adjustingEntries')}
          label={t('entries')}
          columns={entryColumns}
          rows={state.adjustingEntries}
          onChange={(rows) => {
            onChange({ ...state, adjustingEntries: rows });
          }}
          createRow={emptyEntryRow}
          maxRows={CASE_LIMITS.adjustingEntries}
          disabled={readOnly}
          errors={gridErrors(errors, 'adjustingEntries', issue)}
          rowLabel={(_, index) => {
            const group = groupOf.get(index);
            if (!group) return <span aria-hidden>·</span>;
            const first = group.rows[0] === index;
            return first ? (
              <span className="text-amber-text">{t('entryN', { n: group.n })}</span>
            ) : (
              <span aria-label={t('entryN', { n: group.n })} className="pl-2 text-text-3">
                │
              </span>
            );
          }}
          rowAside={(_, index) => {
            const group = groupOf.get(index);
            if (!group || group.rows[group.rows.length - 1] !== index) return null;
            return (
              <BalanceCheck
                debit={group.debit}
                credit={group.credit}
                format={plain}
                labels={balanceLabels}
              />
            );
          }}
          footer={{
            label: t('total'),
            cells: { debit: plain(totals.debit), credit: plain(totals.credit) },
          }}
          labels={labels}
        />
        <BalanceCheck
          size="full"
          debit={totals.debit}
          credit={totals.credit}
          format={plain}
          labels={{ ...balanceLabels, debit: tb('totalDebit'), credit: tb('totalCredit') }}
        />
      </section>

      <section aria-labelledby="case-note-title" className="space-y-3">
        <SectionTitle id="case-note-title" n="03" title={t('note')} />
        <TextArea
          id={caseFieldId('note')}
          label={t('noteLabel')}
          hint={t('noteHint')}
          rows={8}
          maxLength={6000}
          value={state.note}
          error={issue(errors.note)}
          aside={
            <span className="font-mono text-xs tabular-nums text-text-3">
              {state.note.trim().length}/6000
            </span>
          }
          onChange={(event) => {
            onChange({ ...state, note: event.target.value });
          }}
        />
      </section>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------------------------
// Auditoría
// ---------------------------------------------------------------------------------------------

function focusSoon(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

/**
 * Respuestas de auditoría: muestra (método, tamaño, justificación y referencias como chips que se
 * pegan de golpe), tabla de excepciones y hallazgos (condición, criterio, causa, efecto,
 * recomendación y riesgo).
 */
export function AuditAnswers({
  state,
  onChange,
  errors,
  readOnly,
}: {
  state: AuditEditor;
  onChange: (next: AuditEditor) => void;
  errors: DeliverableErrors;
  readOnly: boolean;
}) {
  const t = useTranslations('caseRound.audit');
  const tf = useTranslations('financeCase');
  const issue = useIssueText();
  const labels = useGridLabels();
  const [announcement, setAnnouncement] = useState('');
  const deviationLabel = (v: (typeof AUDIT_DEVIATION_TYPES)[number]) => tf(`deviationTypes.${v}`);
  const sample = state.sample;
  const declared = Number(sample.size) || 0;

  const exceptionColumns: GridColumn[] = [
    {
      key: 'transactionRef',
      header: t('cols.ref'),
      placeholder: 'FAC-0001',
      maxLength: 20,
      width: 'w-40',
      parsePaste: (raw) => refCell(raw, AUDIT_REF_PREFIXES),
    },
    {
      key: 'deviationType',
      header: t('cols.deviation'),
      kind: 'select',
      options: AUDIT_DEVIATION_TYPES.map((value) => ({ value, label: deviationLabel(value) })),
      parsePaste: (raw) => matchOption(AUDIT_DEVIATION_TYPES, deviationLabel, raw),
    },
  ];

  const patchSample = (patch: Partial<AuditEditor['sample']>) => {
    onChange({ ...state, sample: { ...sample, ...patch } });
  };
  const patchFinding = (index: number, patch: Partial<AuditEditor['findings'][number]>) => {
    onChange({
      ...state,
      findings: state.findings.map((f, i) => (i === index ? { ...f, ...patch } : f)),
    });
  };

  return (
    <fieldset disabled={readOnly} className="min-w-0 space-y-10 disabled:opacity-90">
      <legend className="sr-only">{t('legend')}</legend>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <PasteTip />

      <section aria-labelledby="case-sample-title" className="space-y-4">
        <SectionTitle id="case-sample-title" n="01" title={t('sample')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <SelectField
            id={caseFieldId('sample.method')}
            label={t('method')}
            value={sample.method}
            error={issue(errors['sample.method'])}
            onChange={(event) => {
              patchSample({ method: event.target.value as AuditSampleMethod | '' });
            }}
          >
            <option value="">{t('choose')}</option>
            {AUDIT_SAMPLE_METHODS.map((value) => (
              <option key={value} value={value}>
                {t(`methods.${value}`)}
              </option>
            ))}
          </SelectField>
          <TextField
            id={caseFieldId('sample.size')}
            label={t('size')}
            inputMode="numeric"
            maxLength={3}
            className="[&_input]:text-right [&_input]:tabular-nums"
            value={sample.size}
            error={issue(errors['sample.size'])}
            onChange={(event) => {
              patchSample({ size: event.target.value.replace(/[^\d]/g, '') });
            }}
          />
        </div>
        <TokenInput
          id={caseFieldId('sample.transactionRefs')}
          label={t('refs')}
          hint={
            declared > 0 && declared !== sample.transactionRefs.length
              ? t('refsMismatch', { n: sample.transactionRefs.length, size: declared })
              : t('refsHint')
          }
          placeholder="FAC-0001"
          values={sample.transactionRefs}
          max={CASE_LIMITS.sampleRefs}
          normalize={(raw) => normalizeRef(raw, AUDIT_REF_PREFIXES)}
          error={issue(errors['sample.transactionRefs'])}
          disabled={readOnly}
          onChange={(transactionRefs) => {
            patchSample({ transactionRefs });
          }}
          labels={{
            remove: (token) => t('removeRef', { ref: token }),
            rejected: (tokens) => t('rejectedRefs', { refs: tokens }),
            added: (n) => t('addedRefs', { n }),
            clear: t('clearRefs'),
          }}
        />
        <TextArea
          id={caseFieldId('sample.justification')}
          label={t('justification')}
          hint={t('justificationHint')}
          rows={4}
          maxLength={2000}
          value={sample.justification}
          error={issue(errors['sample.justification'])}
          onChange={(event) => {
            patchSample({ justification: event.target.value });
          }}
        />
      </section>

      <section aria-labelledby={caseFieldId('exceptions')} className="space-y-3">
        <SectionTitle
          id={caseFieldId('exceptions')}
          n="02"
          title={t('exceptions')}
          aside={<p className="text-xs text-text-3">{t('exceptionsHint')}</p>}
        />
        <SectionError message={issue(errors.exceptions)} />
        <GridEditor
          id={caseFieldId('exceptions')}
          label={t('exceptions')}
          columns={exceptionColumns}
          rows={state.exceptions}
          onChange={(rows) => {
            onChange({ ...state, exceptions: rows });
          }}
          createRow={emptyExceptionRow}
          maxRows={CASE_LIMITS.exceptions}
          disabled={readOnly}
          errors={gridErrors(errors, 'exceptions', issue)}
          labels={labels}
        />
      </section>

      <section aria-labelledby={caseFieldId('findings')} className="space-y-4">
        <SectionTitle
          id={caseFieldId('findings')}
          n="03"
          title={t('findings')}
          aside={
            <span className="font-mono text-xs text-amber-text">
              {state.findings.length}/{CASE_LIMITS.findings}
            </span>
          }
        />
        <SectionError message={issue(errors.findings)} />
        <ol className="space-y-4">
          {state.findings.map((finding, index) => {
            const base = `findings.${index}`;
            const name = t('findingN', { n: index + 1 });
            return (
              <li key={finding.id} className="space-y-4 border border-border bg-panel p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="flex items-baseline gap-3">
                    <span className="font-mono text-2xl font-medium leading-none tabular-nums text-amber-text">
                      H{index + 1}
                    </span>
                    <span className="label-mono text-text-3">{name}</span>
                  </p>
                  <div className="flex items-center gap-2">
                    <ReorderControls
                      index={index}
                      count={state.findings.length}
                      disabled={readOnly}
                      onMove={(delta) => {
                        onChange({ ...state, findings: moveRow(state.findings, index, delta) });
                        setAnnouncement(t('moved', { name, n: index + delta + 1 }));
                        focusSoon(`${finding.id}-${delta < 0 ? 'up' : 'down'}`);
                      }}
                      upLabel={t('moveUp', { name })}
                      downLabel={t('moveDown', { name })}
                      handleLabel={t('handle', { name })}
                      upId={`${finding.id}-up`}
                      downId={`${finding.id}-down`}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={readOnly || state.findings.length <= 1}
                      aria-label={t('removeFinding', { name })}
                      onClick={() => {
                        onChange({
                          ...state,
                          findings: state.findings.filter((_, i) => i !== index),
                        });
                        setAnnouncement(t('removed', { name }));
                        focusSoon('case-add-finding');
                      }}
                    >
                      ✕
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  {FINDING_FIELDS.map((field) => (
                    <TextArea
                      key={field}
                      id={caseFieldId(`${base}.${field}`)}
                      label={t(`fields.${field}`)}
                      hint={t(`hints.${field}`)}
                      rows={3}
                      maxLength={1500}
                      className={field === 'recommendation' ? 'xl:col-span-2' : undefined}
                      value={finding[field]}
                      error={issue(errors[`${base}.${field}`])}
                      onChange={(event) => {
                        patchFinding(index, { [field]: event.target.value });
                      }}
                    />
                  ))}
                </div>
                <div className="space-y-1">
                  <SegmentedControl
                    name={caseFieldId(`${base}.risk`)}
                    legend={t('fields.risk')}
                    size="sm"
                    disabled={readOnly}
                    value={finding.risk || 'NONE'}
                    onChange={(value) => {
                      patchFinding(index, { risk: value === 'NONE' ? '' : (value as AuditRisk) });
                    }}
                    options={[
                      { value: 'NONE', label: '—' },
                      ...AUDIT_RISKS.map((value) => ({ value, label: t(`risks.${value}`) })),
                    ]}
                  />
                  <SectionError message={issue(errors[`${base}.risk`])} />
                </div>
              </li>
            );
          })}
        </ol>
        <Button
          id="case-add-finding"
          variant="outline"
          disabled={readOnly || state.findings.length >= CASE_LIMITS.findings}
          onClick={() => {
            onChange({ ...state, findings: [...state.findings, emptyFinding()] });
            focusSoon(caseFieldId(`findings.${state.findings.length}.condition`));
          }}
        >
          + {t('addFinding')}
        </Button>
      </section>
    </fieldset>
  );
}
