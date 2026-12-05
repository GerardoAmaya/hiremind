import type { ReportView, SharedReportView } from '@hiremind/shared';

/**
 * Lo que pinta el informe de solo lectura (pantalla y PDF): la vista compartida sin vencimiento.
 * La decisión de contratación es opcional: la trae el enlace compartido (solo valor y fecha).
 */
export type ReportDocumentView = Omit<SharedReportView, 'expiresAt' | 'decision' | 'decidedAt'> &
  Partial<Pick<SharedReportView, 'decision' | 'decidedAt'>>;

/**
 * Informe del reclutador -> documento imprimible. Misma selección que la vista pública de la API
 * (toSharedReportView): nada interno (ids, modelo, prompt, ajustes, resumen al candidato).
 */
export function toReportDocument(view: ReportView, organizationName: string): ReportDocumentView {
  return {
    language: view.language,
    template: view.template,
    evaluationMode: view.evaluationMode,
    organizationName,
    candidate: { name: view.candidate.name },
    job: { title: view.job.title, level: view.job.level },
    parts: view.parts,
    score: view.score,
    renormalized: view.renormalized,
    missingParts: view.missingParts,
    verdict: view.verdict,
    needsHumanReview: view.needsHumanReview,
    narrative: view.narrative,
    generatedAt: view.generatedAt,
  };
}

/** `?auto=1`: la vista de impresión abre el diálogo al cargar (una sola vez). */
export const AUTO_PRINT_PARAM = 'auto';
