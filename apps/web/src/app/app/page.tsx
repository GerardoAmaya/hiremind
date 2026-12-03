import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Workspace } from '@/features/workspace/workspace';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('app');
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

export default function WorkspacePage() {
  return <Workspace />;
}
