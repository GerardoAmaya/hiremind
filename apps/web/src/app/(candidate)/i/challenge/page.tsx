import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CandidateChallengeView } from '@/features/challenge/candidate-challenge';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('candidateChallenge');
  return { title: t('metaTitle') };
}

/** Reto técnico del candidato (cookie hm_cs). Ruta estática: tiene prioridad sobre /i/[token]. */
export default function CandidateChallengePage() {
  return <CandidateChallengeView />;
}
