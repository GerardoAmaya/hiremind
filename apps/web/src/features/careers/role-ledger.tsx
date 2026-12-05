import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { PublicJobDetail } from '@hiremind/shared';
import { buttonVariants, cn, HudFrame, Icon } from '@hiremind/ui';
import { formatMinutes, processMinutes } from '@/lib/careers/process';
import { formatLocation, formatSalaryRange } from '@/lib/careers/posting';
import { APPLY_ANCHOR } from '@/lib/careers/anchors';

type PublicJob = PublicJobDetail['job'];

/**
 * Ficha de la vacante en el héroe (derecha desde lg; debajo de los chips en móvil, en dos columnas):
 * salario (o "No publicado", sin inventar), modalidad, ubicación, contrato, idioma de la entrevista,
 * el proceso con su duración total, la fecha y, si la empresa lo fijó (fase B), cuándo responde. Debajo, "Aplicar" (lleva al formulario): el llamado a
 * aplicar queda arriba del pliegue. Su centinela (data-apply-cta) decide cuándo el masthead y la
 * barra móvil ofrecen aplicar.
 */
export async function RoleLedger({
  job,
  org,
  responseSlaDays = null,
}: {
  job: PublicJob;
  /** Nombre de la empresa (para su compromiso de respuesta). */
  org?: string;
  /** Compromiso de respuesta en días hábiles (fase B); sin él, la fila no se pinta. */
  responseSlaDays?: number | null;
}) {
  const t = await getTranslations('careers.job');
  const tp = await getTranslations('careers.posting');
  const tm = await getTranslations('careers.manifest');
  const tlang = await getTranslations('careers.languages');
  const tledger = await getTranslations('careers.ledger');
  const locale = await getLocale();
  const format = await getFormatter();
  const location = formatLocation(job.location, locale);
  const rows: { key: string; label: string; value: ReactNode; wide?: boolean }[] = [
    {
      key: 'salary',
      label: tp('salaryLabel'),
      wide: true,
      value:
        job.salary !== null ? (
          <span className="font-mono tabular-nums text-foreground">
            {formatSalaryRange(job.salary, locale)}{' '}
            <span className="font-sans text-sm text-text-2">
              {tp(`period.${job.salary.period}`)}
            </span>
          </span>
        ) : (
          <span className="text-text-2">{t('salaryHidden')}</span>
        ),
    },
  ];
  if (job.workplaceType !== null) {
    rows.push({
      key: 'mode',
      label: tp('workplaceLabel'),
      value: tp(`workplace.${job.workplaceType}`),
    });
  }
  if (location !== null) {
    rows.push({
      key: 'where',
      label: tp('locationLabel'),
      value: job.workplaceType === 'REMOTE' ? tp('remoteFrom', { country: location }) : location,
    });
  }
  if (job.employmentType !== null) {
    rows.push({
      key: 'type',
      label: tp('employmentLabel'),
      value: tp(`employment.${job.employmentType}`),
    });
  }
  rows.push(
    { key: 'lang', label: tm('language'), value: tlang(job.language) },
    {
      key: 'process',
      label: t('process'),
      wide: true,
      value: t('processValue', {
        mode: job.process,
        duration: formatMinutes(processMinutes(job.process)),
      }),
    },
    {
      key: 'posted',
      label: t('posted'),
      value: (
        <time dateTime={job.postedAt} className="font-mono text-sm tabular-nums">
          {format.dateTime(new Date(job.postedAt), { dateStyle: 'medium' })}
        </time>
      ),
    },
  );
  if (responseSlaDays !== null && org !== undefined) {
    rows.push({
      key: 'response',
      label: tledger('responseKey'),
      // Corto: la ficha ya es de la empresa ("≤ 5 días hábiles"); el nombre va para lectores.
      value: (
        <>
          <span className="sr-only">{tledger('responseSla', { org, days: responseSlaDays })}</span>
          <span aria-hidden>{t('responseValue', { days: responseSlaDays })}</span>
        </>
      ),
    });
  }
  return (
    <HudFrame className="self-start px-5 pb-5 pt-4">
      <p
        id="role-ledger"
        className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-text-2"
      >
        {t('ledger')}
      </p>
      <dl
        aria-labelledby="role-ledger"
        className="mt-2 grid grid-cols-2 gap-x-4 border-b border-border max-lg:gap-y-3 max-lg:pb-4 max-lg:pt-2 lg:grid-cols-1 lg:divide-y lg:divide-border"
      >
        {rows.map((row) => (
          <div
            key={row.key}
            className={cn(
              'min-w-0 lg:grid lg:grid-cols-[7rem_minmax(0,1fr)] lg:items-baseline lg:gap-3 lg:py-2.5',
              row.wide === true && 'max-lg:col-span-2',
            )}
          >
            <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-text-2">
              {row.label}
            </dt>
            <dd className="mt-0.5 text-[0.9375rem] leading-snug text-foreground lg:mt-0">
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      <a
        href={`#${APPLY_ANCHOR}`}
        data-apply-cta
        className={cn(
          buttonVariants({ variant: 'brand', size: 'lg' }),
          'hm-nudge mt-5 w-full [--hm-nudge-x:0px] [--hm-nudge-y:2px]',
        )}
      >
        {t('applyCta')}
        <Icon name="arrowDown" />
      </a>
    </HudFrame>
  );
}
