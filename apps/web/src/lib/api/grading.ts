import {
  gradeProgressSchema,
  gradeViewSchema,
  type GradeProgress,
  type GradeView,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';

const seg = encodeURIComponent;

/**
 * Endpoints de F5 · calificación del reto (packages/shared/src/grading.ts). Solo reclutador
 * (OWNER o RECRUITER); el candidato nunca ve su calificación.
 */
export function createGradingApi(client: ApiClient = apiClient) {
  const base = (orgId: string, interviewId: string) =>
    `/orgs/${seg(orgId)}/interviews/${seg(interviewId)}/grade`;
  return {
    /** Vista completa (404 si todavía no hay calificación). */
    get(orgId: string, interviewId: string, signal?: AbortSignal): Promise<GradeView> {
      return client.json(base(orgId, interviewId), { schema: gradeViewSchema, signal });
    },
    /** Reintento (202): solo FAILED o READY parcial; si no, 409. */
    retry(orgId: string, interviewId: string): Promise<GradeView> {
      return client.json(`${base(orgId, interviewId)}/retry`, {
        method: 'POST',
        schema: gradeViewSchema,
      });
    },
    /** Sondeo de la terminal en vivo: eventos con seq mayor que `after` y cola del log. */
    events(
      orgId: string,
      interviewId: string,
      after: number,
      signal?: AbortSignal,
    ): Promise<GradeProgress> {
      const cursor = Math.max(0, Math.floor(after));
      return client.json(`${base(orgId, interviewId)}/events?after=${cursor}`, {
        schema: gradeProgressSchema,
        signal,
      });
    },
  };
}

export type GradingApi = ReturnType<typeof createGradingApi>;
export const gradingApi = createGradingApi();
