import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ProfileEditor } from '@/features/candidate-account/profile-editor';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('candidateAccount.profile');
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

/** "Mi perfil" de la cuenta de candidato. */
export default function CandidateProfilePage() {
  return <ProfileEditor />;
}
