import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { ApplicationsInbox } from '@/features/careers/applications-inbox';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('applications');
  return { title: t('metaTitle') };
}

export default function Page() {
  return (
    // useSearchParams en el cliente necesita su límite de Suspense.
    <Suspense>
      <ApplicationsInbox />
    </Suspense>
  );
}
