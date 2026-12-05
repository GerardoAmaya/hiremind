import {
  CANDIDATE_ACCOUNT_CONSENT_VERSION,
  candidateAccountAppliedSchema,
  candidateAccountProfileSchema,
  candidateApplicationListSchema,
  candidateCvUrlSchema,
  candidateInterviewSessionSchema,
  candidateInvitationResentSchema,
  candidateMagicLinkPreviewSchema,
  candidateMagicLinkSentSchema,
  candidateProfileProposalSchema,
  candidateProvidersSchema,
  candidateSessionSchema,
  candidateVerifiedSchema,
  sanitizeCandidateReturnTo,
  type CandidateAccountApplied,
  type CandidateAccountProfile,
  type CandidateApplication,
  type CandidateCvUrl,
  type CandidateInterviewSession,
  type CandidateMagicLinkPreview,
  type CandidateProfileInput,
  type CandidateProfileProposal,
  type CandidateSession,
  type CandidateVerified,
  type Locale,
  type Page,
} from '@hiremind/shared';
import { createApiClient, type ApiClient } from './client';
import { toQuery, type PageParams } from './page-query';

const seg = encodeURIComponent;

/**
 * Cliente del reino de candidatos: su propio refresh (/candidate-auth/refresh, cookie hm_cr).
 * Nunca toca el refresh de empresa, así una sesión no puede rotar la otra.
 */
export const candidateClient = createApiClient({ refreshPath: '/candidate-auth/refresh' });

/** Inicio de Google para candidatos (navegación completa: la API responde 302 hacia Google). */
export const CANDIDATE_GOOGLE_START_PATH = '/api/v1/candidate-auth/google/start';

export function candidateGoogleHref(options: {
  consent: boolean;
  locale: Locale;
  returnTo?: string | null | undefined;
}): string {
  const params = new URLSearchParams({ locale: options.locale });
  // Solo pesa si la cuenta aún no existe: sin la casilla, la API responde consent_required.
  if (options.consent) params.set('consent', CANDIDATE_ACCOUNT_CONSENT_VERSION);
  const returnTo = sanitizeCandidateReturnTo(options.returnTo);
  if (returnTo !== null) params.set('returnTo', returnTo);
  return `${CANDIDATE_GOOGLE_START_PATH}?${params.toString()}`;
}

export function createCandidateAccountApi(client: ApiClient = candidateClient) {
  return {
    async providers(): Promise<{ google: boolean }> {
      return client.json('/candidate-auth/providers', {
        schema: candidateProvidersSchema,
        refreshOnUnauthorized: false,
      });
    },
    /** La casilla solo viaja si está marcada: quien ya tiene cuenta entra sin ella. */
    async requestMagicLink(input: {
      email: string;
      locale: Locale;
      consent: boolean;
      returnTo?: string | null | undefined;
    }): Promise<void> {
      const returnTo = sanitizeCandidateReturnTo(input.returnTo);
      await client.json('/candidate-auth/magic-link', {
        body: {
          email: input.email,
          locale: input.locale,
          ...(input.consent
            ? { consent: true, consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION }
            : {}),
          ...(returnTo !== null ? { returnTo } : {}),
        },
        schema: candidateMagicLinkSentSchema,
        refreshOnUnauthorized: false,
      });
    },
    /** A qué correo (enmascarado) entra el link, sin consumirlo. */
    previewMagicLink(token: string): Promise<CandidateMagicLinkPreview> {
      return client.json('/candidate-auth/magic-link/preview', {
        body: { token },
        schema: candidateMagicLinkPreviewSchema,
        refreshOnUnauthorized: false,
      });
    },
    verifyMagicLink(token: string, consent = false): Promise<CandidateVerified> {
      return client.json('/candidate-auth/magic-link/verify', {
        body: {
          token,
          ...(consent ? { consent: true, consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION } : {}),
        },
        schema: candidateVerifiedSchema,
        refreshOnUnauthorized: false,
      });
    },
    me(signal?: AbortSignal): Promise<CandidateSession> {
      return client.json('/candidate-auth/me', { schema: candidateSessionSchema, signal });
    },
    logout(): Promise<void> {
      return client.send('/candidate-auth/logout', {
        method: 'POST',
        refreshOnUnauthorized: false,
      });
    },

    profile(signal?: AbortSignal): Promise<CandidateAccountProfile> {
      return client.json('/candidate-account/profile', {
        schema: candidateAccountProfileSchema,
        signal,
      });
    },
    updateProfile(input: CandidateProfileInput): Promise<CandidateAccountProfile> {
      return client.json('/candidate-account/profile', {
        method: 'PUT',
        body: input,
        schema: candidateAccountProfileSchema,
      });
    },
    replaceCv(file: File): Promise<CandidateAccountProfile> {
      const form = new FormData();
      form.append('cv', file);
      return client.json('/candidate-account/cv', {
        body: form,
        schema: candidateAccountProfileSchema,
      });
    },
    cvUrl(): Promise<CandidateCvUrl> {
      return client.json('/candidate-account/cv/url', { schema: candidateCvUrlSchema });
    },
    importFromCv(file: File): Promise<CandidateProfileProposal> {
      const form = new FormData();
      form.append('cv', file);
      return client.json('/candidate-account/import', {
        body: form,
        schema: candidateProfileProposalSchema,
      });
    },
    /** "Mis aplicaciones" por página (las más nuevas primero). */
    applications(signal?: AbortSignal, page: PageParams = {}): Promise<Page<CandidateApplication>> {
      const qs = toQuery({ cursor: page.cursor, limit: page.limit });
      return client.json(`/candidate-account/applications${qs}`, {
        schema: candidateApplicationListSchema,
        signal,
      });
    },
    deleteDataAt(applicationId: string): Promise<void> {
      return client.send(`/candidate-account/applications/${seg(applicationId)}/delete-data`, {
        method: 'POST',
      });
    },
    async resendInvitation(applicationId: string): Promise<void> {
      await client.json(`/candidate-account/applications/${seg(applicationId)}/resend-invitation`, {
        method: 'POST',
        schema: candidateInvitationResentSchema,
      });
    },
    /**
     * "Ir a la entrevista": la API fija la cookie de entrevista hm_cs (la misma del link del
     * correo) y responde la ruta del área de entrevista. El token del link nunca viaja.
     */
    openInterview(applicationId: string): Promise<CandidateInterviewSession> {
      return client.json(
        `/candidate-account/applications/${seg(applicationId)}/interview-session`,
        { method: 'POST', schema: candidateInterviewSessionSchema },
      );
    },
    exportData(): Promise<Blob> {
      return client.blob('/candidate-account/export', { accept: 'application/json' });
    },
    deleteAccount(confirmEmail: string): Promise<void> {
      return client.send('/candidate-account/delete', { body: { confirmEmail } });
    },

    apply(
      slug: string,
      jobId: string,
      input: {
        consentVersion: string;
        motivation: string;
        locale: Locale;
        turnstileToken?: string | undefined;
      },
    ): Promise<CandidateAccountApplied> {
      return client.json(`/careers/${seg(slug)}/jobs/${seg(jobId)}/applications/account`, {
        body: {
          consent: true,
          consentVersion: input.consentVersion,
          locale: input.locale,
          ...(input.motivation.trim() ? { motivation: input.motivation.trim() } : {}),
          ...(input.turnstileToken ? { turnstileToken: input.turnstileToken } : {}),
        },
        schema: candidateAccountAppliedSchema,
      });
    },
  };
}

export const candidateAccountApi = createCandidateAccountApi();
