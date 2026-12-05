import { getTranslations } from 'next-intl/server';
import { cn, HudFrame } from '@hiremind/ui';
import { AI_INTERVIEW_ID } from '@/lib/careers/anchors';

/**
 * "Lo que necesitas saber" (héroe, lg+): lo práctico que ninguna página de empleos dice arriba.
 * Solo constantes de la plataforma (aplicar sin cuenta, la entrevista por voz y quién decide) y, sin
 * compromiso de la empresa todavía, cómo se avisa. Filas que suben en cascada al cargar (40 ms).
 */
export async function TrustLedger({ org, className }: { org: string; className?: string }) {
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
    { key: 'response', dt: t('responseKey'), dd: t('responseFallback') },
  ];
  return (
    <HudFrame className={cn('self-start px-5 pb-2 pt-4', className)}>
      <p
        id="careers-ledger"
        className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-text-2"
      >
        {t('label')}
      </p>
      <dl aria-labelledby="careers-ledger" className="hm-ledger-in mt-2 divide-y divide-border">
        {rows.map((row) => (
          <div
            key={row.key}
            className="grid grid-cols-[6.25rem_minmax(0,1fr)] items-baseline gap-3 py-3 lg-short:py-2"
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

/** Versión móvil del ledger: tres pastillas que caben en dos líneas como mucho (sin scroll). */
export async function TrustPills({ className }: { className?: string }) {
  const t = await getTranslations('careers.ledger');
  return (
    <ul aria-label={t('label')} className={cn('flex flex-wrap gap-2', className)}>
      {[t('pillApply'), t('pillVoice'), t('pillHuman')].map((pill) => (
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
