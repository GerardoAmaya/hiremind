'use client';

import { useTranslations } from 'next-intl';
import { buttonVariants, cn, CopyButton, Icon } from '@hiremind/ui';
import { shareLinks } from '@/lib/careers/posting';

export interface ShareBarProps {
  /** URL absoluta y canónica del puesto (la arma el servidor con SITE_URL). */
  readonly url: string;
  readonly title: string;
  readonly org: string;
  /** Página de la empresa (no una vacante): cambia el título y el id del encabezado. */
  readonly scope?: 'job' | 'page' | undefined;
  readonly className?: string | undefined;
}

// Los enlaces usan la misma variante del sistema que "Copiar link": los tres botones se ven iguales.
// hm-nudge: el ícono avanza un poco al pasar o enfocar (sale hacia otra pestaña).
const linkClass = cn(
  buttonVariants({ variant: 'outline', size: 'sm' }),
  'hm-nudge [--hm-nudge-x:1px] [--hm-nudge-y:-1px]',
);

/**
 * Compartir el puesto: enlaces simples a LinkedIn y WhatsApp (sin scripts de terceros ni
 * rastreadores) y copiar el link. Se abren en otra pestaña con rel="noopener noreferrer".
 */
export function ShareBar({ url, title, org, scope = 'job', className }: ShareBarProps) {
  const t = useTranslations('careers.share');
  const links = shareLinks(url, t('message', { title, org }));
  const headingId = scope === 'page' ? 'careers-share' : 'job-share';
  return (
    <section aria-labelledby={headingId} data-reveal="block" className={cn('space-y-3', className)}>
      <h2 id={headingId} className="text-sm text-text-2">
        {scope === 'page' ? t('titlePage') : t('title')}
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        <a href={links.linkedin} target="_blank" rel="noopener noreferrer" className={linkClass}>
          <Icon name="share" />
          {t('linkedin')}
          <span className="sr-only"> {t('newTab')}</span>
        </a>
        <a href={links.whatsapp} target="_blank" rel="noopener noreferrer" className={linkClass}>
          <Icon name="chat" />
          {t('whatsapp')}
          <span className="sr-only"> {t('newTab')}</span>
        </a>
        <CopyButton
          value={url}
          label={t('copy')}
          copiedLabel={t('copied')}
          failedLabel={t('copyFailed')}
        />
      </div>
    </section>
  );
}
