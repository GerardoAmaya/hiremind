'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CASE_EVIDENCE_MAX_BYTES, type CaseEvidenceView } from '@hiremind/shared';
import { FileDrop, Notice, SegmentedMeter } from '@hiremind/ui';
import { caseApi, caseErrorKind, type CaseErrorKind } from '@/lib/api/case';
import { checkEvidence, EVIDENCE_ACCEPT } from '@/lib/case/case';
import { useLocalTime } from '@/features/challenge/use-clock';

const MB = 1024 * 1024;

export function formatBytes(bytes: number): string {
  return bytes >= MB
    ? `${(bytes / MB).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

type Upload =
  | { status: 'idle' }
  | { status: 'uploading'; name: string; size: number; progress: number }
  | { status: 'rejected'; reason: 'type' | 'size' | 'empty' }
  | { status: 'failed'; kind: CaseErrorKind };

/**
 * Evidencia: el Excel de trabajo del candidato (.xlsx, como mucho 5 MB). Se revisa en el cliente
 * antes de subir y el servidor lo vuelve a validar sin ejecutar nada. Solo se muestra lo que el
 * servidor confirmó (fecha y tamaño); el nombre local se ve únicamente mientras sube.
 */
export function EvidenceUpload({
  evidence,
  onUploaded,
  onConflict,
  onSessionLost,
  disabled,
}: {
  evidence: CaseEvidenceView | null;
  onUploaded: (evidence: CaseEvidenceView) => void;
  onConflict: () => void;
  onSessionLost: () => void;
  disabled: boolean;
}) {
  const t = useTranslations('caseRound.evidence');
  const local = useLocalTime();
  const [upload, setUpload] = useState<Upload>({ status: 'idle' });

  const onFile = async (file: File | null) => {
    if (!file) return;
    const check = checkEvidence(file);
    if (!check.ok) {
      setUpload({ status: 'rejected', reason: check.reason });
      return;
    }
    setUpload({ status: 'uploading', name: file.name, size: file.size, progress: 0 });
    try {
      const view = await caseApi.uploadEvidence(file, (progress) => {
        setUpload((current) =>
          current.status === 'uploading' ? { ...current, progress } : current,
        );
      });
      setUpload({ status: 'idle' });
      onUploaded(view);
    } catch (error) {
      const kind = caseErrorKind(error);
      if (kind === 'conflict') onConflict();
      if (kind === 'session') {
        onSessionLost();
        return;
      }
      setUpload({ status: 'failed', kind });
    }
  };

  const error =
    upload.status === 'rejected'
      ? t(`rejected.${upload.reason}`, { max: formatBytes(CASE_EVIDENCE_MAX_BYTES) })
      : upload.status === 'failed'
        ? t(`failed.${upload.kind}`)
        : undefined;

  return (
    <section aria-labelledby="case-evidence-title" className="space-y-3">
      <h2 id="case-evidence-title" className="label-mono text-text-3">
        <span className="mr-2 text-amber-text">04</span>
        {t('title')}
      </h2>
      <p className="text-sm text-text-2">{t('lede')}</p>
      <FileDrop
        id="case-evidence"
        label={evidence ? t('replace') : t('label')}
        prompt={t('prompt')}
        accept={EVIDENCE_ACCEPT}
        hint={t('hint', { max: formatBytes(CASE_EVIDENCE_MAX_BYTES) })}
        error={error}
        disabled={disabled || upload.status === 'uploading'}
        file={
          upload.status === 'uploading'
            ? { name: upload.name, sizeLabel: formatBytes(upload.size) }
            : null
        }
        onFile={(file) => void onFile(file)}
      />
      {upload.status === 'uploading' ? (
        <div className="space-y-1.5" aria-live="polite">
          <p className="flex justify-between font-mono text-xs text-text-2">
            <span>{t('uploading')}</span>
            <span className="tabular-nums">{Math.round(upload.progress * 100)}%</span>
          </p>
          <SegmentedMeter
            value={upload.progress}
            tone="candidate"
            label={t('progress', { n: Math.round(upload.progress * 100) })}
          />
        </div>
      ) : null}
      <div aria-live="polite">
        {evidence && upload.status !== 'uploading' ? (
          <Notice tone="pass" label={t('okLabel')}>
            {t('uploaded', {
              time: local.timeWithSeconds(evidence.uploadedAt),
              size: formatBytes(evidence.sizeBytes),
            })}
          </Notice>
        ) : null}
      </div>
    </section>
  );
}
