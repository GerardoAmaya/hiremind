import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AdminOrgDetail } from '@/features/admin/admin-org-detail';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.detail');
  return { title: t('metaTitle') };
}

export default async function Page({ params }: PageProps<'/admin/orgs/[orgId]'>) {
  const { orgId } = await params;
  return <AdminOrgDetail orgId={orgId} />;
}
