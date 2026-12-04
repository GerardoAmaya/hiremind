'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { SharedReportView } from '@hiremind/shared';
import { Skeleton } from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { isApiError } from '@/lib/api/errors';
import { reportShareApi } from '@/lib/api/report-share';
import { PrintButton } from './print-button';
import { ReportDocument } from './report-document';

type ViewApi = Pick<typeof reportShareApi, 'view'>;

type State =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'rate_limited' }
  | { status: 'ready'; report: SharedReportView };

/**
 * Página pública del enlace compartido (/r/[token], sin cuenta). El token viaja en el body de un
 * POST, nunca en una query a la API. Vencido, revocado, desconocido o cualquier otro fallo: la
 * MISMA pantalla genérica "enlace no disponible" (sin pistas). Solo el límite de peticiones tiene
 * su propio aviso, porque reintentar más tarde sí ayuda.
 */
export function SharedReportPage({
  token,
  api = reportShareApi,
}: {
  token: string;
  api?: ViewApi;
}) {
  const t = useTranslations('share.public');
  const dates = useDateFormat();
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    api
      .view(token, controller.signal)
      .then((report) => {
        setState({ status: 'ready', report });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState(
          isApiError(error) && error.code === 'rate_limited'
            ? { status: 'rate_limited' }
            : { status: 'unavailable' },
        );
      });
    return () => {
      controller.abort();
    };
  }, [api, token]);

  if (state.status === 'loading') {
    return (
      <div aria-busy="true" className="space-y-6">
        <p role="status" className="label-mono text-text-3">
          {t('loading')}
        </p>
        <Skeleton className="h-16 w-2/3" />
        <Skeleton className="h-48" />
        <Skeleton className="h-40" />
      </div>
    );
  }

  if (state.status !== 'ready') {
    const limited = state.status === 'rate_limited';
    return (
      <section
        aria-labelledby="shared-unavailable"
        className="mx-auto max-w-xl space-y-4 border border-dashed border-border px-6 py-12 text-center"
      >
        <p aria-hidden className="font-mono text-sm text-amber-text">
          {limited ? '429' : '404'} {'//'} {t('code')}
        </p>
        <h1 id="shared-unavailable" className="font-condensed text-3xl font-semibold">
          {limited ? t('limitedTitle') : t('unavailableTitle')}
        </h1>
        <p className="text-pretty text-text-2">
          {limited ? t('limitedBody') : t('unavailableBody')}
        </p>
      </section>
    );
  }

  const { report } = state;
  const expires = dates.dateTime(report.expiresAt);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border border-border bg-panel px-4 py-3 print:hidden">
        <p className="text-sm text-text-2">
          <span className="label-mono mr-2 text-amber-text">{t('readOnly')}</span>
          {t('expires', { date: expires })}
        </p>
        <PrintButton />
      </div>
      <ReportDocument report={report} footnote={t('footnote', { date: expires })} />
    </div>
  );
}
