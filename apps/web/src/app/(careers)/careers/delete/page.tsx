import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ApplicationLinkAction } from '@/features/careers/application-link-action';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('careers.delete');
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

/** Borrado de los datos de una aplicación desde el link del correo (token en el #). */
export default function DeleteApplicationDataPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-8 lg:py-24">
      <ApplicationLinkAction action="delete" />
    </div>
  );
}
