import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AdminOverview } from '@/features/admin/admin-overview';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.overview');
  return { title: t('metaTitle') };
}

export default function Page() {
  return <AdminOverview />;
}
