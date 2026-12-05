import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CANDIDATE_SEARCH_MAX } from '@hiremind/shared';
import { CandidatesList } from '@/features/candidates/candidates-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('candidates');
  return { title: t('metaTitle') };
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Solo `?archived=1` activa el filtro (lista blanca); la clave remonta si la paleta lo cambia.
  // `?q=` es texto libre acotado (la API lo valida de nuevo con candidateListQuerySchema).
  const params = await searchParams;
  const showArchived = params.archived === '1';
  const query = typeof params.q === 'string' ? params.q.slice(0, CANDIDATE_SEARCH_MAX) : '';
  return (
    <CandidatesList
      key={showArchived ? 'archived' : 'active'}
      initialShowArchived={showArchived}
      initialQuery={query}
    />
  );
}
