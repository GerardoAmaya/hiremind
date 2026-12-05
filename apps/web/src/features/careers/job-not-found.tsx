'use client';

import { useParams } from 'next/navigation';
import { ORG_SLUG_PARAM_PATTERN } from '@hiremind/shared';
import { NotFoundView, type NotFoundCopy } from '@/features/shell/not-found-view';
import { careersPath } from '@/lib/careers/paths';

/**
 * 404 de una vacante: el not-found de Next no recibe params, así que el slug sale de la URL (solo
 * si cumple el patrón) para ofrecer "Ver las vacantes de la empresa".
 */
export function JobNotFoundView({ copy, backLabel }: { copy: NotFoundCopy; backLabel: string }) {
  const params = useParams<{ orgSlug?: string }>();
  const slug = params.orgSlug;
  const valid = typeof slug === 'string' && ORG_SLUG_PARAM_PATTERN.test(slug);
  return (
    <NotFoundView
      inset
      copy={copy}
      links={valid ? [{ href: careersPath(slug), label: backLabel }] : []}
    />
  );
}
