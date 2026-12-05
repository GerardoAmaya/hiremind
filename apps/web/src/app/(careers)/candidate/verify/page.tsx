import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CandidateVerify } from '@/features/candidate-account/candidate-verify';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('candidateAccount.verify');
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

/** Canje del link mágico de la cuenta de candidato (token en el #). */
export default function CandidateVerifyPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-8 lg:py-24">
      <CandidateVerify />
    </div>
  );
}
