'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Button, Notice, Skeleton } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import type { Resource } from './use-resource';

/** Pinta carga (skeleton + texto para lectores), error con reintento o el contenido. */
export function LoadState<T>({
  resource,
  onRetry,
  loadingLabel,
  skeleton,
  children,
}: {
  resource: Resource<T>;
  onRetry: () => void;
  loadingLabel: string;
  skeleton?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  const t = useTranslations('common');
  const apiErrorText = useApiErrorText();
  if (resource.status === 'loading') {
    return (
      <div aria-busy="true" className="space-y-3">
        <p role="status" className="label-mono text-text-3">
          {loadingLabel}
        </p>
        {skeleton ?? <TableSkeleton />}
      </div>
    );
  }
  if (resource.status === 'error') {
    return (
      <div className="space-y-4">
        <Notice tone="fail">{apiErrorText(resource.code)}</Notice>
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  return <>{children(resource.data)}</>;
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-px border border-border bg-border">
      <Skeleton className="h-9" />
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-12" />
      ))}
    </div>
  );
}
