import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ApplicationLinkAction } from '@/features/careers/application-link-action';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('careers.confirm');
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

/** Confirmación del correo de una aplicación (link de un solo uso; el token va en el #). */
export default function ConfirmApplicationPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-8 lg:py-24">
      <ApplicationLinkAction action="confirm" />
    </div>
  );
}
