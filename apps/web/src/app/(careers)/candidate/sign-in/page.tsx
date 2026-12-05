import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { parseCandidateAuthErrorCode, sanitizeCandidateReturnTo } from '@hiremind/shared';
import { CandidateSignIn } from '@/features/candidate-account/candidate-sign-in';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('candidateAccount.signIn');
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * Entrada a la cuenta de candidato. A la izquierda, qué da la cuenta (y que es opcional); a la
 * derecha, el panel cian de entrada. `returnTo` y `error` llegan por query y se validan en lista
 * blanca antes de usarse.
 */
export default async function CandidateSignInPage({
  searchParams,
}: PageProps<'/candidate/sign-in'>) {
  const params = await searchParams;
  const returnTo = sanitizeCandidateReturnTo(first(params.returnTo));
  const error = parseCandidateAuthErrorCode(first(params.error));
  const deleted = first(params.deleted) === '1';
  const t = await getTranslations('candidateAccount.signIn');
  const perks = ['apply', 'track', 'control'] as const;

  // Móvil: título, panel de entrada y después lo que da la cuenta (entrar es la tarea). Escritorio:
  // texto a la izquierda y el panel fijo a la derecha.
  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-8 lg:grid-cols-[minmax(0,1fr)_27rem] lg:gap-x-20 lg:gap-y-10 lg:py-20">
      <div className="space-y-5 lg:col-start-1 lg:row-start-1">
        <h1 className="max-w-[18ch] text-balance font-condensed text-4xl font-semibold leading-[1.02] tracking-tight sm:text-6xl">
          {t('title')}
        </h1>
        <p className="max-w-[52ch] text-pretty text-lg text-text-2">{t('lead')}</p>
      </div>
      <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:pt-2">
        <CandidateSignIn returnTo={returnTo} error={error} deleted={deleted} />
      </div>
      <div className="space-y-8 lg:col-start-1 lg:row-start-2">
        <dl className="max-w-[56ch] divide-y divide-border border-y border-border">
          {perks.map((perk) => (
            <div key={perk} className="grid gap-1 py-4 sm:grid-cols-[13rem_1fr] sm:gap-6">
              <dt className="font-medium text-foreground">{t(`perks.${perk}.title`)}</dt>
              <dd className="text-text-2">{t(`perks.${perk}.body`)}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-text-3">{t('optional')}</p>
      </div>
    </div>
  );
}
