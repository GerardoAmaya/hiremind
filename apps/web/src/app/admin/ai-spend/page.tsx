import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { AdminAiSpend } from '@/features/admin/admin-ai-spend';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.aiSpend');
  return { title: t('metaTitle') };
}

export default function Page() {
  // useSearchParams en el cliente necesita su límite de Suspense.
  return (
    <Suspense>
      <AdminAiSpend />
    </Suspense>
  );
}
