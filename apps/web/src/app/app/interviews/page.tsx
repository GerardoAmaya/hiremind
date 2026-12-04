import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { InterviewsBoard } from '@/features/interviews/interviews-board';
import { parseDecisionFilter } from '@/lib/hiring/status';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('interviews');
  return { title: t('metaTitle') };
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // `?decision=` en lista blanca; la clave remonta el tablero si la paleta cambia el filtro.
  const decision = parseDecisionFilter((await searchParams).decision);
  return <InterviewsBoard key={decision} initialDecision={decision} />;
}
