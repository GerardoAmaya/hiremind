import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { SharedReportPage } from '@/features/report/shared-report-page';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('share.public');
  // Título genérico: el nombre del candidato no va a la pestaña ni al historial.
  return { title: t('metaTitle') };
}

export default async function Page({ params }: PageProps<'/r/[token]'>) {
  const { token } = await params;
  // El token se valida en la API (formato y hash); aquí solo se acota antes de enviarlo.
  return <SharedReportPage token={token.slice(0, 256)} />;
}
