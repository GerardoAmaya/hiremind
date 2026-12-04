import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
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
  const showArchived = (await searchParams).archived === '1';
  return (
    <CandidatesList key={showArchived ? 'archived' : 'active'} initialShowArchived={showArchived} />
  );
}
