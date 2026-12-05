'use client';

import { useTranslations } from 'next-intl';
import { LoadMore } from '@hiremind/ui';
import type { ApiErrorCode } from '@/lib/api/errors';

/** Lo que el pie necesita de useCursorList. */
export interface LoadMoreSource {
  readonly items: readonly unknown[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly moreError: ApiErrorCode | null;
  readonly loadMore: () => void;
}

/** Pie "Cargar más" con los textos de la app (es/en) para cualquier lista por cursor. */
export function ListLoadMore({
  list,
  total,
  attached,
  className,
}: {
  list: LoadMoreSource;
  /** Total conocido (p. ej. de un resumen) para el medidor y "X de Y". */
  total?: number | undefined;
  /** false si la lista no tiene borde propio (tarjetas sueltas): el pie lleva caja completa. */
  attached?: boolean | undefined;
  className?: string | undefined;
}) {
  const t = useTranslations('common.pagination');
  const shown = list.items.length;
  const known = total !== undefined && total >= shown;
  return (
    <LoadMore
      shown={shown}
      total={known ? total : undefined}
      hasMore={list.hasMore}
      loading={list.loadingMore}
      // Solo `common` (también lo reciben la página de empleos y el área del candidato).
      error={list.moreError ? t('error') : null}
      onLoadMore={list.loadMore}
      attached={attached}
      className={className}
      labels={{
        more: t('more'),
        loading: t('loading'),
        status: known ? t('statusOf', { shown, total }) : t('status', { shown }),
        end: t('end', { shown }),
        retry: t('retry'),
      }}
    />
  );
}
