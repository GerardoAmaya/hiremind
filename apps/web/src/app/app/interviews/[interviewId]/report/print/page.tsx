import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { ReportPrintView } from '@/features/report/report-print-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('share.print');
  return { title: t('metaTitle') };
}

export default async function Page({
  params,
}: PageProps<'/app/interviews/[interviewId]/report/print'>) {
  const { interviewId } = await params;
  // useSearchParams (?auto=1) necesita un límite de Suspense.
  return (
    <Suspense>
      <ReportPrintView interviewId={interviewId} />
    </Suspense>
  );
}
