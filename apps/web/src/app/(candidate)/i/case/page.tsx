import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CaseLoader } from '@/features/case/case-loader';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('caseRound');
  return { title: t('metaTitle') };
}

/** Reto CASE del candidato: contabilidad y auditoría (cookie hm_cs). Ruta estática: tiene prioridad sobre /i/[token]. */
export default function CandidateCasePage() {
  return <CaseLoader />;
}
