import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ApplicationsList } from '@/features/candidate-account/applications-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('candidateAccount.applications');
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

/** "Mis aplicaciones": estado de cada aplicación hecha con la cuenta. */
export default function CandidateApplicationsPage() {
  return <ApplicationsList />;
}
