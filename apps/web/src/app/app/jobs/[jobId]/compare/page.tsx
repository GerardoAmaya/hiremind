import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { CandidateCompare } from '@/features/compare/candidate-compare';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('compare');
  return { title: t('metaTitle') };
}

/** Comparar candidatos de una vacante (la selección vive en ?ids=...). */
export default async function Page({ params }: PageProps<'/app/jobs/[jobId]/compare'>) {
  const { jobId } = await params;
  return (
    <Suspense>
      <CandidateCompare jobId={jobId} />
    </Suspense>
  );
}
