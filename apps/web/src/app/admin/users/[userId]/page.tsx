import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AdminUserDetail } from '@/features/admin/admin-user-detail';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.userDetail');
  return { title: t('metaTitle') };
}

export default async function Page({ params }: PageProps<'/admin/users/[userId]'>) {
  const { userId } = await params;
  return <AdminUserDetail userId={userId} />;
}
