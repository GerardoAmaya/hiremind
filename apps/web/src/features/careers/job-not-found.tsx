'use client';

import { useParams } from 'next/navigation';
import { orgSlugParamSchema } from '@hiremind/shared';
import { NotFoundView, type NotFoundCopy } from '@/features/shell/not-found-view';
import { careersPath } from '@/lib/api/careers';

/**
 * 404 de una vacante: el not-found de Next no recibe params, así que el slug sale de la URL (solo
 * si cumple el patrón) para ofrecer "Ver las vacantes de la empresa".
 */
export function JobNotFoundView({ copy, backLabel }: { copy: NotFoundCopy; backLabel: string }) {
  const params = useParams<{ orgSlug?: string }>();
  const slug = orgSlugParamSchema.safeParse(params.orgSlug);
  return (
    <NotFoundView
      inset
      copy={copy}
      links={slug.success ? [{ href: careersPath(slug.data), label: backLabel }] : []}
    />
  );
}
