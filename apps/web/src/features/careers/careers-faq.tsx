import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

const QUESTIONS = ['1', '2', '3', '4'] as const;

/**
 * Preguntas frecuentes con <details> nativo (sin JS; se abren con teclado y lectores de pantalla
 * por defecto). Donde el navegador lo admite, la altura se anima (careers.css).
 */
export async function CareersFaq({ org }: { org: string }) {
  const t = await getTranslations('careers.faq');
  return (
    <div className="space-y-4 border-t border-border pt-8">
      <h3 className="font-condensed text-2xl font-semibold leading-tight">{t('title')}</h3>
      <div className="hm-faq max-w-[70ch] divide-y divide-border border-y border-border">
        {QUESTIONS.map((n) => (
          <details key={n} className="group">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 py-3 text-foreground">
              <span className="font-medium">{t(`q${n}`)}</span>
              <span
                aria-hidden
                className="hm-faq-mark relative size-3 shrink-0 before:absolute before:inset-x-0 before:top-1/2 before:h-px before:bg-text-2 after:absolute after:inset-y-0 after:left-1/2 after:w-px after:bg-text-2"
              />
            </summary>
            <p className="pb-4 pr-8 text-pretty text-text-2">
              {n === '4'
                ? t.rich('a4', {
                    link: (chunks) => (
                      <Link
                        href="/careers/delete"
                        className="text-foreground underline decoration-brand-mark underline-offset-4"
                      >
                        {chunks}
                      </Link>
                    ),
                  })
                : t(`a${n}`, { org })}
            </p>
          </details>
        ))}
      </div>
    </div>
  );
}
