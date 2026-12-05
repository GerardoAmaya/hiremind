import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { sanitizeCandidateReturnTo } from '@hiremind/shared';
import { ProfileEditor } from '@/features/candidate-account/profile-editor';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('candidateAccount.profile');
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

/**
 * "Mi perfil" de la cuenta de candidato. `?returnTo=` (solo una vacante de /careers, saneado)
 * muestra "Volver a la vacante": llega desde "Subir CV" del panel de aplicar.
 */
export default async function CandidateProfilePage({
  searchParams,
}: PageProps<'/candidate/profile'>) {
  const raw = (await searchParams).returnTo;
  const safe = sanitizeCandidateReturnTo(typeof raw === 'string' ? raw : null);
  const returnTo = safe?.startsWith('/careers/') ? safe : null;
  return <ProfileEditor returnTo={returnTo} />;
}
