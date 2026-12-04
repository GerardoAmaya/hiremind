'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { buttonVariants, Notice, Skeleton } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { reportApi } from '@/lib/api/report';
import { AUTO_PRINT_PARAM, toReportDocument } from '@/lib/report/document';
import { PrintButton } from './print-button';
import { ReportDocument } from './report-document';

/**
 * Vista de impresión del reclutador (/app/interviews/[id]/report/print): el mismo documento que ve
 * quien abre un enlace compartido, listo para "Guardar como PDF". Con ?auto=1 abre el diálogo de
 * impresión una vez cargado (y quita el parámetro para que recargar no lo repita).
 */
export function ReportPrintView({ interviewId }: { interviewId: string }) {
  const t = useTranslations('share.print');
  const apiErrorText = useApiErrorText();
  const { organization } = useSession();
  const params = useSearchParams();
  const auto = params.get(AUTO_PRINT_PARAM) === '1';
  const { state } = useResource(`report-print:${organization.id}:${interviewId}`, (signal) =>
    reportApi.get(organization.id, interviewId, signal),
  );
  const printed = useRef(false);
  const back = `/app/interviews/${encodeURIComponent(interviewId)}`;
  const ready = state.status === 'ready' && state.data.status === 'READY';

  useEffect(() => {
    if (!ready || !auto || printed.current) return;
    printed.current = true;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    // Un cuadro después: que el documento ya esté pintado antes de abrir el diálogo.
    const id = window.requestAnimationFrame(() => {
      window.print();
    });
    return () => {
      window.cancelAnimationFrame(id);
    };
  }, [ready, auto]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={back} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
          ← {t('back')}
        </Link>
        {ready ? <PrintButton /> : null}
      </div>
      {state.status === 'loading' ? (
        <div aria-busy="true" className="space-y-4">
          <p role="status" className="label-mono text-text-3">
            {t('loading')}
          </p>
          <Skeleton className="h-16 w-2/3" />
          <Skeleton className="h-48" />
        </div>
      ) : state.status === 'error' ? (
        <Notice tone="fail">{apiErrorText(state.code)}</Notice>
      ) : state.data.status !== 'READY' ? (
        <Notice tone="warn">{t('notReady')}</Notice>
      ) : (
        <ReportDocument report={toReportDocument(state.data, organization.name)} />
      )}
    </div>
  );
}
