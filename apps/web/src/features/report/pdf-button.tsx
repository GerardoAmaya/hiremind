'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { reportApi } from '@/lib/api/report';

type PdfState = 'idle' | 'busy' | 'done' | ApiErrorCode;

/**
 * Exportar el informe a PDF. El PDF lo genera el servidor (sin librerías en el navegador): se
 * pide a la ruta con la sesión, se guarda con un enlace temporal y se libera la URL del blob.
 * El nombre del archivo no lleva datos personales (igual que el Content-Disposition de la API).
 */
export function PdfButton({
  orgId,
  interviewId,
  disabled,
}: {
  orgId: string;
  interviewId: string;
  disabled?: boolean;
}) {
  const t = useTranslations('report.pdf');
  const apiErrorText = useApiErrorText();
  const [state, setState] = useState<PdfState>('idle');

  const download = async () => {
    setState('busy');
    try {
      const blob = await reportApi.pdf(orgId, interviewId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `hiremind-report-${interviewId}.pdf`;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Se libera después: algunos navegadores leen la URL tras el clic.
      window.setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 10_000);
      setState('done');
    } catch (error) {
      setState(isApiError(error) ? error.code : 'internal');
    }
  };

  const message =
    state === 'idle' || state === 'busy'
      ? null
      : state === 'done'
        ? t('done')
        : state === 'conflict'
          ? t('notReady')
          : state === 'rate_limited'
            ? t('rateLimited')
            : apiErrorText(state);

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button
        variant="outline"
        size="sm"
        onClick={() => void download()}
        loading={state === 'busy'}
        disabled={disabled === true || state === 'busy'}
        aria-describedby="report-pdf-status"
      >
        {state === 'busy' ? t('busy') : t('action')}
      </Button>
      <span
        id="report-pdf-status"
        role="status"
        aria-live="polite"
        className={
          state === 'done'
            ? 'font-mono text-[0.6875rem] text-pass'
            : 'font-mono text-[0.6875rem] text-fail'
        }
      >
        {message}
      </span>
    </span>
  );
}
