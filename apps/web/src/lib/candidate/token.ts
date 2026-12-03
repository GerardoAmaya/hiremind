import { candidateSessionRequestSchema, type CandidateInterview } from '@hiremind/shared';

/** Ruta limpia del área del candidato: tras el canje, el token desaparece de la barra. */
export const CANDIDATE_HOME = '/i';

const tokenShape = candidateSessionRequestSchema.shape.token;

export function isCandidateTokenShape(token: string): boolean {
  return tokenShape.safeParse(token).success;
}

interface HistoryLike {
  readonly state: unknown;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

interface LocationLike {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}

/**
 * Quita el token de la URL sin recargar (history.replaceState): así no queda en el historial, en
 * capturas de pantalla ni en un Referer. Conserva el estado de history (lo usa el router de Next).
 * Devuelve true si cambió algo.
 */
export function stripTokenFromUrl(history: HistoryLike, location: LocationLike): boolean {
  if (!location.pathname.startsWith(`${CANDIDATE_HOME}/`) && !location.search && !location.hash) {
    return false;
  }
  history.replaceState(history.state, '', CANDIDATE_HOME);
  return true;
}

// Un canje por token aunque el efecto corra dos veces (StrictMode) o el componente se remonte.
const inFlight = new Map<string, Promise<CandidateInterview>>();

export function exchangeOnce(
  token: string,
  exchange: (token: string) => Promise<CandidateInterview>,
): Promise<CandidateInterview> {
  let pending = inFlight.get(token);
  if (!pending) {
    pending = exchange(token).finally(() => {
      // Se olvida tras un rato breve: suficiente para cubrir el doble montaje.
      setTimeout(() => inFlight.delete(token), 5_000);
    });
    inFlight.set(token, pending);
  }
  return pending;
}
