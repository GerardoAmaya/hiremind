import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { AdminUsers } from '@/features/admin/admin-users';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.users');
  return { title: t('metaTitle') };
}

export default function Page() {
  // useSearchParams en el cliente necesita su límite de Suspense.
  return (
    <Suspense>
      <AdminUsers />
    </Suspense>
  );
}
