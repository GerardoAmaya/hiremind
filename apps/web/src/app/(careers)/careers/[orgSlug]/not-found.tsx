import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { NotFoundView } from '@/features/shell/not-found-view';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Empresa desconocida, suspendida o sin página pública: 404 dentro del marco de careers. */
export default async function CareersCompanyNotFound() {
  const t = await getTranslations('careers.notFound');
  const tn = await getTranslations('notFound');
  return (
    <NotFoundView
      inset
      copy={{
        code: tn('code'),
        title: t('companyTitle'),
        body: t('companyBody'),
        home: tn('home'),
      }}
      after={[{ href: '/candidate/applications', label: t('myApplications') }]}
    />
  );
}
