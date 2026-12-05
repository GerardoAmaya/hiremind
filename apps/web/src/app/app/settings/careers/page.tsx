import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CareersBrandingSettings } from '@/features/careers/careers-branding-settings';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('careersBranding');
  return { title: t('metaTitle') };
}

// Ajustes → Página de empleos (marca pública de la empresa).
export default function Page() {
  return <CareersBrandingSettings />;
}
