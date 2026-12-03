import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CandidateFlow } from '@/features/candidate-area/candidate-flow';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('candidate');
  return { title: t('metaTitle') };
}

/** Ruta limpia tras el canje: retoma la sesión del candidato con la cookie hm_cs. */
export default function CandidateHomePage() {
  return <CandidateFlow />;
}
