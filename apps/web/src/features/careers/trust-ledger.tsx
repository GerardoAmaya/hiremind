import { getTranslations } from 'next-intl/server';
import { cn, HudFrame } from '@hiremind/ui';
import { AI_INTERVIEW_ID } from '@/lib/careers/anchors';

/**
 * "Lo que necesitas saber" (héroe, lg+): lo práctico que ninguna página de empleos dice arriba.
 * Constantes de la plataforma (aplicar sin cuenta, la entrevista por voz y quién decide), cuándo
 * responde la empresa (su compromiso público si lo fijó, fase B; si no, que se avisa por correo en
 * cada paso) y, si alguna vacante lo publica, en cuántas se ve el salario. Filas que suben en
 * cascada al cargar (40 ms).
 */
export async function TrustLedger({
  org,
  responseSlaDays = null,
  salaried = 0,
  total = 0,
  className,
}: {
  org: string;
  /** Compromiso de respuesta de la empresa en días hábiles (fase B); null = sin compromiso. */
  responseSlaDays?: number | null;
  /** Vacantes con salario publicado (la fila solo aparece si hay al menos una). */
  salaried?: number;
  total?: number;
  className?: string;
}) {
  const t = await getTranslations('careers.ledger');
  const rows = [
    { key: 'apply', dt: t('applyKey'), dd: t('applyValue') },
    {
      key: 'interview',
      dt: t('interviewKey'),
      dd: (
        <>
          {t('interviewValue')}{' '}
          <a
            href={`#${AI_INTERVIEW_ID}`}
            className="whitespace-nowrap text-brand-text underline decoration-brand-mark/60 underline-offset-4 hover:decoration-brand-mark"
          >
            {t('interviewWhat')}
          </a>
        </>
      ),
    },
    { key: 'decides', dt: t('decidesKey'), dd: t('decidesValue', { org }) },
    {
      key: 'response',
      dt: t('responseKey'),
      dd:
        responseSlaDays !== null
          ? t('responseSla', { org, days: responseSlaDays })
          : t('responseFallback'),
    },
  ];
  if (salaried > 0) {
    // Derivado de las vacantes publicadas: cuántas dicen el salario (nunca un rango inventado).
    rows.push({
      key: 'salary',
      dt: t('salaryKey'),
      dd: t('salaryValue', { count: salaried, total }),
    });
  }
  // Solo con la fila de salario (cinco filas): en pantallas bajas el rótulo queda para lectores y
  // las filas se compactan, para no empujar la primera vacante bajo el pliegue (1280x720). Con
  // cuatro filas se ve como en A1.
  const compact = salaried > 0;
  return (
    <HudFrame
      className={cn('self-start px-5 pb-2 pt-4', compact && 'lg-short:pt-2', className)}
      data-ledger-compact={compact ? '' : undefined}
    >
      <p
        id="careers-ledger"
        className={cn(
          'font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-text-2',
          compact && 'lg-short:sr-only',
        )}
      >
        {t('label')}
      </p>
      <dl
        aria-labelledby="careers-ledger"
        className={cn('hm-ledger-in mt-2 divide-y divide-border', compact && 'lg-short:mt-0')}
      >
        {rows.map((row) => (
          <div
            key={row.key}
            className={cn(
              'grid grid-cols-[6.25rem_minmax(0,1fr)] items-baseline gap-3 py-3',
              compact && 'lg-short:py-1.5',
            )}
          >
            <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-text-2">
              {row.dt}
            </dt>
            <dd className="text-[0.9375rem] leading-snug text-foreground">{row.dd}</dd>
          </div>
        ))}
      </dl>
    </HudFrame>
  );
}

/**
 * Versión móvil del ledger: tres pastillas (cuatro si la empresa fijó cuándo responde) que caben en
 * dos líneas como mucho (sin scroll).
 */
export async function TrustPills({
  className,
  responseSlaDays = null,
}: {
  className?: string;
  responseSlaDays?: number | null;
}) {
  const t = await getTranslations('careers.ledger');
  const pills = [t('pillApply'), t('pillVoice'), t('pillHuman')];
  if (responseSlaDays !== null) pills.push(t('pillSla', { days: responseSlaDays }));
  return (
    <ul aria-label={t('label')} className={cn('flex flex-wrap gap-2', className)}>
      {pills.map((pill) => (
        <li
          key={pill}
          className="inline-flex h-8 items-center whitespace-nowrap border border-border bg-background px-3 font-mono text-xs text-text-2"
        >
          {pill}
        </li>
      ))}
    </ul>
  );
}
