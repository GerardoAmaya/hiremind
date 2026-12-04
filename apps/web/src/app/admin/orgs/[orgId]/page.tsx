import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AdminOrgDetail } from '@/features/admin/admin-org-detail';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.detail');
  return { title: t('metaTitle') };
}

export default async function Page({ params, searchParams }: PageProps<'/admin/orgs/[orgId]'>) {
  const { orgId } = await params;
  // `?created=1`: se acaba de dar de alta desde el panel (aviso de invitación enviada).
  const created = (await searchParams).created === '1';
  return <AdminOrgDetail orgId={orgId} created={created} />;
}
