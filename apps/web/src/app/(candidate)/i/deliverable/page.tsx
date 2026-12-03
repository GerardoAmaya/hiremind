import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CandidateDeliverableView } from '@/features/deliverable/candidate-deliverable';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('deliverable');
  return { title: t('metaTitle') };
}

/** Entregable del candidato, retos DELIVERABLE (cookie hm_cs). Ruta estática: tiene prioridad sobre /i/[token]. */
export default function CandidateDeliverablePage() {
  return <CandidateDeliverableView />;
}
