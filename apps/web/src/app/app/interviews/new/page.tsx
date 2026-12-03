import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { InviteInterview } from '@/features/interviews/invite-interview';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('inviteInterview');
  return { title: t('metaTitle') };
}

// Solo ids sueltos (string); el componente los valida contra las listas cargadas.
function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' && value.length <= 64 ? value : undefined;
}

export default async function Page({ searchParams }: PageProps<'/app/interviews/new'>) {
  const query = await searchParams;
  return (
    <InviteInterview
      initialJobId={single(query.jobId)}
      initialCandidateId={single(query.candidateId)}
    />
  );
}
