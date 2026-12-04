import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { GithubSettings } from '@/features/settings/github-settings';
import { parseSetupResult } from '@/lib/github/github';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('githubSettings');
  return { title: t('metaTitle') };
}

/**
 * Ajustes → Integraciones → GitHub. El callback de instalación vuelve a /settings/github?result=…
 * (contrato), que next.config redirige aquí conservando la query.
 */
export default async function Page({ searchParams }: PageProps<'/app/settings/github'>) {
  const { result, github, reason } = await searchParams;
  return <GithubSettings setupNotice={parseSetupResult({ result, github, reason })} />;
}
