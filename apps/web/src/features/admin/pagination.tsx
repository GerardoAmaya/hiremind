'use client';

import { useTranslations } from 'next-intl';
import { Pager } from '@hiremind/ui';
import { totalPages } from '@/lib/admin/org-query';

/**
 * Paginación de servidor de las tablas del panel (página y total conocidos): el Pager del sistema
 * de diseño con los textos de `admin.pagination`.
 */
export function Pagination({
  page,
  pageSize,
  total,
  onPage,
  tour,
  label,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  tour?: string;
  label: string;
}) {
  const t = useTranslations('admin.pagination');
  const pages = totalPages(total, pageSize);
  return (
    <Pager
      page={page}
      pages={pages}
      onPage={onPage}
      label={label}
      tour={tour}
      labels={{ prev: t('prev'), next: t('next'), status: t('status', { page, pages, total }) }}
    />
  );
}
