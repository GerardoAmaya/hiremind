import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { AdminAudit } from '@/features/admin/admin-audit';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.audit');
  return { title: t('metaTitle') };
}

export default function Page() {
  // useSearchParams en el cliente necesita su límite de Suspense.
  return (
    <Suspense>
      <AdminAudit />
    </Suspense>
  );
}
