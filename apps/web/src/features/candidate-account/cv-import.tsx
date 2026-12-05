'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import type { CandidateProfileProposal } from '@hiremind/shared';
import { Button, Icon, Notice } from '@hiremind/ui';
import { candidateAccountApi } from '@/lib/api/candidate-account';
import { isApiError } from '@/lib/api/errors';
import { CV_MAX_MB, validateCvFile } from '@/lib/hiring/cv-file';

type Failure = 'quota' | 'rate' | 'unavailable' | 'file' | 'network';

/**
 * Estado del recuadro: `idle` (nunca importó), `imported` (acaba de pasar una propuesta al
 * formulario en esta visita) o `ready` (ya tiene un CV en su perfil). En los dos últimos el
 * recuadro confirma y ofrece "Importar de nuevo".
 */
export type CvImportStatus = 'idle' | 'imported' | 'ready';

export interface CvImportProps {
  readonly onProposal: (proposal: CandidateProfileProposal, file: File) => void;
  /** Al volver de "Descartar propuesta": el foco regresa al botón de importar. */
  readonly focusOnMount?: boolean;
  readonly status?: CvImportStatus;
}

function failureOf(error: unknown): Failure {
  if (!isApiError(error)) return 'network';
  if (error.code === 'quota_exceeded') return 'quota';
  if (error.status === 429) return 'rate';
  if (error.code === 'ai_unavailable' || error.status === 503) return 'unavailable';
  if (error.status === 415 || error.status === 400 || error.status === 413) return 'file';
  return 'network';
}

/**
 * "Importar desde CV (PDF)": la IA lee el PDF y propone campos; nada se guarda solo (la revisión
 * vive en ImportReview). Incluye el atajo para quien no tiene CV: el PDF del perfil de LinkedIn.
 */
export function CvImport({ onProposal, focusOnMount = false, status = 'idle' }: CvImportProps) {
  const t = useTranslations('candidateAccount.importer');
  const tc = useTranslations('careers.apply.cvErrors');
  const uid = useId();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState<string | null>(null);
  const done = status !== 'idle';
  const [failure, setFailure] = useState<{ kind: Failure; detail?: string } | null>(null);

  useEffect(() => {
    if (focusOnMount) document.getElementById(`${uid}-choose`)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al montar.
  }, []);

  const read = async (file: File | undefined) => {
    if (input.current) input.current.value = '';
    if (!file) return;
    setFailure(null);
    const problem = await validateCvFile(file);
    if (problem) {
      setFailure({ kind: 'file', detail: tc(problem, { max: CV_MAX_MB }) });
      return;
    }
    setReading(file.name);
    try {
      const proposal = await candidateAccountApi.importFromCv(file);
      onProposal(proposal, file);
    } catch (error) {
      setFailure({ kind: failureOf(error) });
    } finally {
      setReading(null);
    }
  };

  return (
    <section
      aria-labelledby={`${uid}-title`}
      aria-busy={reading !== null}
      className={
        done
          ? 'relative border border-pass/40 px-5 py-5'
          : 'relative border border-dashed border-candidate/50 px-5 py-5'
      }
    >
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-[56ch] space-y-2">
          <h2
            id={`${uid}-title`}
            className="flex items-center gap-2 font-condensed text-xl font-medium"
          >
            {done ? <Icon name="check" className="text-pass" /> : null}
            {status === 'imported'
              ? t('importedTitle')
              : status === 'ready'
                ? t('readyTitle')
                : t('title')}
          </h2>
          <p className="text-sm text-text-2">
            {status === 'imported'
              ? t('importedBody')
              : status === 'ready'
                ? t('readyBody')
                : t('body')}
          </p>
          <p id={`${uid}-hint`} className="text-sm text-text-3">
            {done ? t('againHint') : t('hint')}
          </p>
        </div>
        <div className="shrink-0">
          <input
            ref={input}
            id={`${uid}-file`}
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(event) => void read(event.target.files?.[0])}
          />
          <Button
            id={`${uid}-choose`}
            variant="outline"
            loading={reading !== null}
            aria-describedby={`${uid}-hint`}
            onClick={() => input.current?.click()}
          >
            <Icon name="upload" />
            {done ? t('again') : t('choose')}
          </Button>
        </div>
      </div>
      {reading ? (
        <p role="status" className="mt-4 flex items-center gap-3 font-mono text-xs text-candidate">
          <Icon name="loader" className="animate-spin motion-reduce:animate-none" />
          <span>{t('reading', { file: reading })}</span>
          <span className="text-text-3">{t('readingDetail')}</span>
        </p>
      ) : null}
      {failure ? (
        <Notice tone={failure.kind === 'file' ? 'fail' : 'warn'} className="mt-4">
          {failure.detail ?? t(`failures.${failure.kind}`)}
        </Notice>
      ) : null}
    </section>
  );
}
