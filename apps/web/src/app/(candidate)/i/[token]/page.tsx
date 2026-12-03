import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CandidateFlow } from '@/features/candidate-area/candidate-flow';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('candidate');
  return { title: t('metaTitle') };
}

/** Entrada por magic link: el cliente canjea el token y lo borra de la URL. */
export default async function CandidateTokenPage({ params }: PageProps<'/i/[token]'>) {
  const { token } = await params;
  return <CandidateFlow token={token} />;
}
