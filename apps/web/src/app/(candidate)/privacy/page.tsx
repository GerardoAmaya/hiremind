import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import {
  CANDIDATE_ACCOUNT_CONSENT_VERSION,
  CANDIDATE_PHOTO_MAX_MB,
  CANDIDATE_PHOTO_SIZE,
  CANDIDATE_PHOTO_URL_TTL_SECONDS,
  SIGNED_URL_TTL_SECONDS,
} from '@hiremind/shared';
import { MonoLabel } from '@hiremind/ui';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('privacy');
  return { title: t('metaTitle') };
}

const DATA = ['voice', 'transcript', 'cv', 'code', 'evaluation', 'technical'] as const;
const PRINCIPLES = ['purpose', 'minimal', 'retention', 'access', 'delete', 'logs'] as const;
/**
 * Cuenta de candidato (opcional): lo que se acepta en /candidate/sign-in con esta versión. Si cambia
 * el texto, cambia CANDIDATE_ACCOUNT_CONSENT_VERSION (despliegue en dos pasos, ver @hiremind/shared).
 */
const ACCOUNT = ['stores', 'photo', 'retention', 'ai', 'export', 'delete', 'orgs'] as const;

/**
 * Página pública "Qué datos guardamos" (plan: Privacidad del candidato). Sin JS propio. La sección
 * #candidate-account es la política que acepta la casilla de las cuentas de candidato.
 */
export default async function PrivacyPage() {
  const t = await getTranslations('privacy');
  const minutes = SIGNED_URL_TTL_SECONDS / 60;
  // Cifras de la foto de perfil desde las mismas constantes que valida la API (sin números a mano).
  const photo = {
    maxMb: CANDIDATE_PHOTO_MAX_MB,
    size: CANDIDATE_PHOTO_SIZE,
    photoMinutes: CANDIDATE_PHOTO_URL_TTL_SECONDS / 60,
  };
  return (
    <article className="space-y-10">
      <header className="space-y-3">
        <MonoLabel className="block text-amber-text">{t('eyebrow')}</MonoLabel>
        <h1 className="text-balance font-condensed text-4xl font-semibold leading-tight sm:text-5xl">
          {t('title')}
        </h1>
        <p className="text-lg text-text-2">{t('lede')}</p>
      </header>

      <section aria-labelledby="privacy-data" className="space-y-3">
        <h2 id="privacy-data" className="label-mono text-text-3">
          {t('dataTitle')}
        </h2>
        <div
          className="overflow-x-auto border border-border bg-panel"
          role="region"
          aria-labelledby="privacy-data"
          tabIndex={0}
        >
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-inset">
                <th scope="col" className="label-mono px-4 py-2.5 font-normal text-text-3">
                  {t('columns.data')}
                </th>
                <th scope="col" className="label-mono px-4 py-2.5 font-normal text-text-3">
                  {t('columns.why')}
                </th>
                <th
                  scope="col"
                  className="label-mono hidden px-4 py-2.5 font-normal text-text-3 sm:table-cell"
                >
                  {t('columns.when')}
                </th>
              </tr>
            </thead>
            <tbody>
              {DATA.map((key) => (
                <tr key={key} className="border-b border-border align-top last:border-b-0">
                  <th scope="row" className="px-4 py-3 font-medium">
                    {t(`data.${key}.name`)}
                    <span className="mt-1 block font-normal text-text-3 sm:hidden">
                      {t(`data.${key}.when`)}
                    </span>
                  </th>
                  <td className="px-4 py-3 text-text-2">{t(`data.${key}.why`)}</td>
                  <td className="hidden px-4 py-3 text-text-3 sm:table-cell">
                    {t(`data.${key}.when`)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="privacy-principles" className="space-y-3">
        <h2 id="privacy-principles" className="label-mono text-text-3">
          {t('principlesTitle')}
        </h2>
        <ol className="divide-y divide-border border border-border bg-panel">
          {PRINCIPLES.map((key, index) => (
            <li key={key} className="flex gap-4 px-5 py-4">
              <span className="font-mono text-xs text-amber-text">
                {String(index + 1).padStart(2, '0')}
              </span>
              <div className="space-y-1">
                <p className="font-medium">{t(`principles.${key}.title`)}</p>
                <p className="text-sm leading-6 text-text-2">
                  {t(`principles.${key}.body`, { minutes })}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section
        id="candidate-account"
        aria-labelledby="privacy-account"
        className="scroll-mt-8 space-y-3"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="privacy-account" className="label-mono text-text-3">
            {t('account.title')}
          </h2>
          <span className="font-mono text-xs text-text-3">
            {t('account.version', { version: CANDIDATE_ACCOUNT_CONSENT_VERSION })}
          </span>
        </div>
        <p className="text-text-2">{t('account.lede')}</p>
        <dl className="divide-y divide-border border border-border border-l-candidate/60 bg-panel">
          {ACCOUNT.map((key) => (
            <div
              key={key}
              className="grid gap-1 px-5 py-4 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-6"
            >
              <dt className="font-medium">{t(`account.items.${key}.title`)}</dt>
              <dd className="text-sm leading-6 text-text-2">
                {t(`account.items.${key}.body`, photo)}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <p className="border-t border-border pt-6 text-sm text-text-3">{t('contact')}</p>
    </article>
  );
}
