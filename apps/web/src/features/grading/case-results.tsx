'use client';

import { useTranslations } from 'next-intl';
import type { CaseEvidenceSignals, CaseScore } from '@hiremind/shared';
import { cn, DataTable, SegmentedMeter, Tag } from '@hiremind/ui';
import { pct } from '@/lib/grading/grading';

type CaseItem = CaseScore['items'][number];

function Check({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return (
    <span className={cn('font-mono text-xs', ok ? 'text-pass' : 'text-fail')}>
      <span aria-hidden>{ok ? '✓ ' : '✗ '}</span>
      {ok ? yes : no}
    </span>
  );
}

/**
 * Parte determinista de un caso contable o de auditoría: puntaje por parte contra la clave
 * oculta, ítems emparejados, faltantes y extras (referencias reportadas que no están en la clave).
 */
export function CaseKeyResults({ score }: { score: CaseScore }) {
  const t = useTranslations('grade.case');
  const matched = score.items.filter((i) => i.found);
  const missed = score.items.filter((i) => !i.found);
  return (
    <div className="space-y-6">
      <div className="grid gap-px border border-border bg-border md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <div className="space-y-2 bg-panel p-5">
          <p className="label-mono text-text-3">{t('keyScore')}</p>
          <p className="font-condensed text-5xl font-semibold tabular-nums text-amber-text">
            {score.score.toFixed(1)}
          </p>
          <p className="font-mono text-xs text-text-2">
            {t('detected', { detected: score.detected, expected: score.expected })}
          </p>
        </div>
        <table className="w-full border-collapse bg-panel text-sm">
          <caption className="sr-only">{t('parts')}</caption>
          <thead>
            <tr className="border-b border-border bg-code">
              <th
                scope="col"
                className="label-mono px-4 py-2 text-left font-normal text-code-foreground/70"
              >
                {t('part')}
              </th>
              <th
                scope="col"
                className="label-mono px-4 py-2 text-right font-normal text-code-foreground/70"
              >
                {t('weight')}
              </th>
              <th
                scope="col"
                className="label-mono px-4 py-2 text-right font-normal text-code-foreground/70"
              >
                {t('partScore')}
              </th>
            </tr>
          </thead>
          <tbody>
            {score.parts.map((p) => (
              <tr key={p.key} className="border-b border-border last:border-b-0">
                <th scope="row" className="px-4 py-2.5 text-left font-normal">
                  {t(`partKey.${p.key}`)}
                </th>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-text-2">
                  {p.weight}%
                </td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">{pct(p.score)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-2">
        <TableTitle text={t('matched', { n: matched.length })} tone="pass" />
        <DataTable<CaseItem>
          caption={t('matched', { n: matched.length })}
          rows={matched}
          rowKey={(r) => r.key}
          empty={t('noMatched')}
          columns={[
            {
              id: 'key',
              header: t('reference'),
              rowHeader: true,
              cell: (r) => <span className="font-mono text-xs text-amber-text">{r.key}</span>,
            },
            {
              id: 'kind',
              header: t('kind'),
              cell: (r) => <Check ok={r.kindCorrect} yes={t('correct')} no={t('wrong')} />,
            },
            {
              id: 'amount',
              header: t('amount'),
              className: 'text-right',
              cell: (r) => <Check ok={r.amountCorrect} yes={t('correct')} no={t('wrong')} />,
            },
          ]}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-2">
          <TableTitle text={t('missed', { n: missed.length })} tone="fail" />
          <DataTable<CaseItem>
            caption={t('missed', { n: missed.length })}
            rows={missed}
            rowKey={(r) => r.key}
            empty={t('noMissed')}
            columns={[
              {
                id: 'key',
                header: t('reference'),
                rowHeader: true,
                cell: (r) => <span className="font-mono text-xs text-fail">{r.key}</span>,
              },
              {
                id: 'state',
                header: t('result'),
                className: 'text-right',
                cell: () => <Check ok={false} yes="" no={t('notFound')} />,
              },
            ]}
          />
        </div>
        <div className="space-y-2">
          <TableTitle text={t('extra', { n: score.falsePositives.length })} tone="amber" />
          <DataTable<string>
            caption={t('extra', { n: score.falsePositives.length })}
            rows={score.falsePositives}
            rowKey={(r) => r}
            empty={t('noExtra')}
            columns={[
              {
                id: 'ref',
                header: t('reference'),
                rowHeader: true,
                cell: (r) => <span className="font-mono text-xs">{r}</span>,
              },
              {
                id: 'state',
                header: t('result'),
                className: 'text-right',
                cell: () => <Tag tone="amber">{t('notInKey')}</Tag>,
              },
            ]}
          />
        </div>
      </div>
    </div>
  );
}

function TableTitle({ text, tone }: { text: string; tone?: 'pass' | 'fail' | 'amber' }) {
  return (
    <p
      aria-hidden
      className={cn(
        'label-mono first:mt-0',
        tone === 'pass'
          ? 'text-pass'
          : tone === 'fail'
            ? 'text-fail'
            : tone === 'amber'
              ? 'text-amber-text'
              : 'text-text-3',
      )}
    >
      {text}
    </p>
  );
}

/** Señales de método del Excel de trabajo: fórmulas vs. valores, tablas dinámicas y vínculos. */
export function CaseEvidencePanel({ evidence }: { evidence: CaseEvidenceSignals | null }) {
  const t = useTranslations('grade.case');
  if (!evidence) {
    return (
      <p className="border border-dashed border-border px-4 py-5 text-sm text-text-3">
        {t('noEvidence')}
      </p>
    );
  }
  const facts: [string, number, string?][] = [
    [t('sheets'), evidence.sheetCount],
    [t('pivots'), evidence.pivotTables],
    [t('tables'), evidence.tables],
    [
      t('externalLinks'),
      evidence.externalLinks,
      evidence.externalLinks > 0 ? 'text-amber-text' : undefined,
    ],
  ];
  return (
    <section aria-labelledby="case-evidence-title" className="space-y-3">
      <h3 id="case-evidence-title" className="label-mono text-text-3">
        {t('evidence')}
      </h3>
      <div className="space-y-4 border border-border bg-panel p-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2 font-mono text-xs">
            <span className="text-candidate">{t('formulas', { n: evidence.formulaCells })}</span>
            <span className="text-text-2">
              {t('formulaRatio', { pct: pct(evidence.formulaRatio) })}
            </span>
            <span className="text-text-3">{t('values', { n: evidence.valueCells })}</span>
          </div>
          <SegmentedMeter
            label={t('formulaMeter', { pct: pct(evidence.formulaRatio) })}
            value={evidence.formulaRatio}
            segments={40}
            tone="candidate"
          />
        </div>
        <dl className="grid grid-cols-2 gap-px bg-border sm:grid-cols-4">
          {facts.map(([label, value, tone]) => (
            <div key={label} className="space-y-1 bg-panel px-3 py-2">
              <dt className="label-mono text-text-3">{label}</dt>
              <dd className={cn('text-right font-mono text-lg tabular-nums', tone)}>{value}</dd>
            </div>
          ))}
        </dl>
        {evidence.externalLinks > 0 ? (
          <p className="font-mono text-xs text-amber-text">{t('externalWarning')}</p>
        ) : null}
      </div>
    </section>
  );
}
