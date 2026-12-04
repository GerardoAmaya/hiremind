'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@hiremind/ui';
import { totalPages } from '@/lib/admin/org-query';

/** Paginación de servidor: anterior / siguiente y "página X de Y" anunciada al cambiar. */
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
    <nav
      aria-label={label}
      data-tour={tour}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <p aria-live="polite" className="font-mono text-xs text-text-3">
        {t('status', { page, pages, total })}
      </p>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => {
            onPage(page - 1);
          }}
        >
          ← {t('prev')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= pages}
          onClick={() => {
            onPage(page + 1);
          }}
        >
          {t('next')} →
        </Button>
      </div>
    </nav>
  );
}
