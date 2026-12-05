'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { Locale } from '@hiremind/shared';
import { Checkbox, CopyBlock, Icon, SegmentedControl } from '@hiremind/ui';
import { embedPath, embedSnippet, type EmbedTheme } from '@/lib/careers/embed';

type LangChoice = Locale | 'auto';

/**
 * "Insertar en tu sitio": arma el código para pegar (iframe de solo lectura con las vacantes y, si
 * se quiere, el script de alto automático) con tema e idioma, muestra la vista previa real y lo
 * copia. La página insertada no tiene formularios ni sesión: cada vacante se abre en otra pestaña.
 */
export function CareersEmbedPanel({ slug, orgName }: { slug: string; orgName: string }) {
  const t = useTranslations('careersEmbed');
  const uid = useId();
  const [theme, setTheme] = useState<EmbedTheme>('dark');
  const [lang, setLang] = useState<LangChoice>('auto');
  const [autoHeight, setAutoHeight] = useState(true);
  const options = { theme, lang: lang === 'auto' ? null : lang };
  // Solo se pinta en el cliente (después de cargar los ajustes): el origen es el del navegador.
  const origin =
    typeof window === 'undefined' ? 'https://hiremind.example' : window.location.origin;
  const snippet = embedSnippet({
    origin,
    slug,
    title: t('iframeTitle', { org: orgName }),
    autoHeight,
    ...options,
  });
  const preview = embedPath(slug, options);

  return (
    <section
      id="embed"
      aria-labelledby={`${uid}-title`}
      className="scroll-mt-24 space-y-6 border-t border-border pt-8"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl space-y-2">
          <h2
            id={`${uid}-title`}
            className="flex items-center gap-2 font-condensed text-2xl font-medium"
          >
            <Icon name="embed" size={20} className="text-amber-text" />
            {t('title')}
          </h2>
          <p className="text-sm text-text-2">{t('lede')}</p>
        </div>
        <a
          href={preview}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-sm text-text-2 hover:text-foreground"
        >
          <Icon name="external" size={14} />
          {t('open')}
          <span className="sr-only">{t('newTab')}</span>
        </a>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5">
          {/* Los controles no se encogen (sus etiquetas se cortaban): si no caben, bajan de línea. */}
          <div className="flex flex-wrap gap-5 [&>fieldset]:shrink-0">
            <SegmentedControl<EmbedTheme>
              name={`${uid}-theme`}
              legend={t('theme')}
              size="sm"
              options={[
                { value: 'dark', label: t('themes.dark') },
                { value: 'light', label: t('themes.light') },
              ]}
              value={theme}
              onChange={setTheme}
            />
            <SegmentedControl<LangChoice>
              name={`${uid}-lang`}
              legend={t('language')}
              size="sm"
              options={[
                { value: 'auto', label: t('languages.auto') },
                { value: 'es', label: t('languages.es') },
                { value: 'en', label: t('languages.en') },
              ]}
              value={lang}
              onChange={setLang}
            />
          </div>
          <Checkbox
            id={`${uid}-auto`}
            label={t('autoHeight')}
            detail={t('autoHeightHint')}
            checked={autoHeight}
            onChange={(event) => {
              setAutoHeight(event.target.checked);
            }}
          />
          <CopyBlock
            title="careers-embed.html"
            label={t('snippetLabel')}
            code={snippet}
            copyLabel={t('copy')}
            copiedLabel={t('copied')}
            failedLabel={t('copyFailed')}
          />
          <ul className="space-y-1.5 text-xs text-text-3">
            <li className="flex gap-2">
              <Icon name="shield" size={14} className="mt-px" />
              {t('safety')}
            </li>
            <li className="flex gap-2">
              <Icon name="external" size={14} className="mt-px" />
              {t('links')}
            </li>
          </ul>
        </div>
        <div className="min-w-0 space-y-2">
          <p className="label-mono text-text-3">{t('preview')}</p>
          <iframe
            key={preview}
            src={preview}
            title={t('iframeTitle', { org: orgName })}
            loading="lazy"
            sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
            className="h-[30rem] w-full border border-border bg-background"
          />
        </div>
      </div>
    </section>
  );
}
