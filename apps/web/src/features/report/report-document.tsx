'use client';

import { useTranslations } from 'next-intl';
import type { ReportDocumentView } from '@/lib/report/document';
import { CellBar, cn, HudFrame, Tag, VerdictScale } from '@hiremind/ui';
import { DecisionChip } from '@/features/interviews/decision-chip';
import { useDateFormat } from '@/features/shell/format';
import { formatScore, partKeysFor, VERDICT_TONE, verdictBands } from '@/lib/report/report';
import { FindingList, Justification } from './report-findings';

const VERDICT_TEXT = {
  pass: 'text-pass',
  candidate: 'text-candidate',
  amber: 'text-amber-text',
  fail: 'text-fail',
} as const;

const scoreTone = (score: number | null) =>
  score === null ? 'muted' : score >= 70 ? 'pass' : score >= 50 ? 'amber' : 'fail';

/**
 * Informe de solo lectura, pensado para pantalla y para imprimir (PDF con window.print()): lo usan
 * la página pública del enlace compartido y la vista de impresión del reclutador. Sin acciones ni
 * datos internos; las partes se recorren tal cual las guarda el informe. Al imprimir: A4, tema
 * claro, sin botones y con salto de página antes de fortalezas y riesgos.
 */
export function ReportDocument({
  report,
  footnote,
}: {
  report: ReportDocumentView;
  /** Línea final (p. ej. "Enlace de solo lectura · vence ..."). */
  footnote?: string;
}) {
  const t = useTranslations('share.document');
  const tp = useTranslations('report.parts');
  const tv = useTranslations('report.verdicts');
  const tl = useTranslations('jobs.levels');
  const tm = useTranslations('jobDetail.modes');
  const dates = useDateFormat();
  // Orden del modo (reto: 4 partes; entrevista técnica: conductual + técnica); cualquier parte
  // guardada que el modo no conozca va al final, para no perder datos.
  const order = partKeysFor(report.evaluationMode);
  const parts = [...report.parts].sort((a, b) => {
    const ia = order.indexOf(a.key);
    const ib = order.indexOf(b.key);
    return (ia === -1 ? order.length : ia) - (ib === -1 ? order.length : ib);
  });
  const tone = report.verdict ? VERDICT_TONE[report.verdict] : 'amber';
  const [whole, decimal] = formatScore(report.score).split('.');

  return (
    <article aria-labelledby="report-doc-title" className="space-y-8 print:space-y-6">
      <header className="space-y-3 border-b border-border pb-6 print:break-inside-avoid">
        <p className="label-mono flex flex-wrap items-center gap-x-3 gap-y-1 text-text-3">
          <span className="text-amber-text">HireMind AI</span>
          <span aria-hidden>{'//'}</span>
          <span>{report.organizationName}</span>
          <span aria-hidden>{'//'}</span>
          <span>{t('kind')}</span>
          <span aria-hidden>{'//'}</span>
          <span>{tm(report.evaluationMode)}</span>
        </p>
        <h1 id="report-doc-title" className="font-condensed text-4xl font-semibold sm:text-5xl">
          {report.candidate.name}
        </h1>
        <p className="text-text-2">
          {report.job.title} · {tl(report.job.level)}
          {report.generatedAt ? (
            <span className="ml-3 font-mono text-xs text-text-3">
              {t('generated', { at: dates.date(report.generatedAt) })}
            </span>
          ) : null}
        </p>
        {/* Sin decisión (o un enlace que no la incluye) no se pinta: "Sin decisión" en un enlace
            reenviado se leería como un resultado. */}
        {report.decision === undefined || report.decision === 'PENDING' ? null : (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="label-mono text-text-3">{t('decision')}</span>
            <DecisionChip decision={report.decision} />
            {report.decidedAt ? (
              <span className="font-mono text-xs text-text-3">
                {t('decidedOn', { at: dates.date(report.decidedAt) })}
              </span>
            ) : null}
          </p>
        )}
      </header>

      <HudFrame className="grid grid-cols-1 gap-0 md:grid-cols-2 print:grid-cols-2 print:break-inside-avoid">
        <section
          aria-labelledby="report-doc-score"
          className="space-y-4 border-b border-border p-6 md:border-b-0 md:border-r print:border-b-0 print:border-r"
        >
          <h2 id="report-doc-score" className="label-mono text-text-3">
            {t('score')}
          </h2>
          {report.score === null ? (
            <p className="font-condensed text-4xl font-medium text-text-3">{t('noScore')}</p>
          ) : (
            <p className="flex items-baseline gap-2">
              <span className="sr-only">
                {t('scoreAria', { score: formatScore(report.score) })}
              </span>
              <span
                aria-hidden
                className="font-condensed text-7xl font-semibold leading-none tabular-nums text-amber-text"
              >
                {whole}
              </span>
              {decimal ? (
                <span
                  aria-hidden
                  className="font-condensed text-3xl font-semibold tabular-nums text-amber-text"
                >
                  .{decimal}
                </span>
              ) : null}
              <span aria-hidden className="font-mono text-sm text-text-3">
                / 100
              </span>
            </p>
          )}
          {report.renormalized ? (
            <p className="text-xs leading-5 text-text-2">
              {t('renormalized', {
                parts: report.missingParts.map((k) => tp(k)).join(', '),
              })}
            </p>
          ) : null}
        </section>
        <section aria-labelledby="report-doc-verdict" className="space-y-4 p-6">
          <h2 id="report-doc-verdict" className="label-mono text-text-3">
            {t('verdict')}
          </h2>
          {report.verdict ? (
            <p
              className={cn(
                'font-condensed text-4xl font-semibold uppercase leading-none tracking-tight',
                VERDICT_TEXT[tone],
              )}
            >
              {tv(report.verdict)}
            </p>
          ) : (
            <p className="font-condensed text-3xl font-semibold uppercase leading-none text-amber-text">
              {t('noVerdict')}
            </p>
          )}
          {report.needsHumanReview ? <Tag tone="amber">▲ {t('review')}</Tag> : null}
          <VerdictScale
            label={t('scaleAria', { score: formatScore(report.score) })}
            score={report.score}
            active={report.verdict}
            bands={verdictBands().map((b) => ({ ...b, label: tv(b.key) }))}
          />
        </section>
      </HudFrame>

      {/* Sin landmark propio: la región desplazable de la tabla ya lleva el nombre de la sección. */}
      <div className="space-y-3 print:break-inside-avoid">
        <h2 id="report-doc-parts" className="label-mono text-text-3">
          {t('parts')}
        </h2>
        <div
          role="region"
          aria-label={t('parts')}
          tabIndex={0}
          className="relative overflow-x-auto border border-border bg-panel print:overflow-visible"
        >
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">{t('partsCaption')}</caption>
            <thead>
              <tr className="border-b border-border bg-inset">
                <th scope="col" className="label-mono px-4 py-2.5 font-normal text-text-3">
                  {t('columns.part')}
                </th>
                <th
                  scope="col"
                  className="label-mono px-4 py-2.5 text-right font-normal text-text-3"
                >
                  {t('columns.weight')}
                </th>
                <th
                  scope="col"
                  className="label-mono px-4 py-2.5 text-right font-normal text-text-3"
                >
                  {t('columns.score')}
                </th>
                <th scope="col" className="px-4 py-2.5">
                  <span className="sr-only">{t('columns.bar')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {parts.map((part) => (
                <tr key={part.key} className="border-b border-border last:border-b-0">
                  <th scope="row" className="px-4 py-3 text-left font-medium">
                    <span className="flex flex-wrap items-center gap-2">
                      {tp(part.key)}
                      {part.status !== 'ok' ? (
                        <Tag tone={part.status === 'missing' ? 'fail' : 'amber'}>
                          {t(`status.${part.status}`)}
                        </Tag>
                      ) : null}
                      {part.adjusted ? <Tag tone="amber">{t('adjusted')}</Tag> : null}
                    </span>
                  </th>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums">
                    {part.weight}%
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-base tabular-nums">
                    {formatScore(part.score)}
                  </td>
                  <td className="px-4 py-3">
                    <CellBar
                      filled={part.score === null ? 0 : Math.round(part.score / 10)}
                      cells={10}
                      tone={scoreTone(part.score)}
                      className="w-28"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <section aria-labelledby="report-doc-justification" className="space-y-3">
        <h2 id="report-doc-justification" className="label-mono text-text-3">
          {t('justification')}
        </h2>
        {report.narrative ? (
          <Justification text={report.narrative.justification} />
        ) : (
          <p className="text-sm text-text-3">{t('noNarrative')}</p>
        )}
      </section>

      {report.narrative ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 print:break-before-page print:grid-cols-1 [&_li]:print:break-inside-avoid">
          <FindingList kind="strengths" findings={report.narrative.strengths} />
          <FindingList kind="concerns" findings={report.narrative.concerns} />
        </div>
      ) : null}

      <footer className="border-t border-border pt-3 font-mono text-[0.6875rem] text-text-3">
        {footnote ?? t('footer')}
      </footer>
    </article>
  );
}
