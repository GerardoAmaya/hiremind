import type { z } from 'zod';
import { ApiError, toApiError } from './errors';

type FetchFn = (input: string, init: RequestInit) => Promise<Response>;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiClientOptions {
  /** Prefijo relativo al origen de la web; Next lo reescribe hacia la API. */
  readonly baseUrl?: string;
  readonly fetch?: FetchFn;
  /** Ruta del refresh (relativa a baseUrl). */
  readonly refreshPath?: string;
}

interface BaseRequest {
  readonly method?: Method;
  /** JSON por defecto; un FormData se envía como multipart (el navegador pone el boundary). */
  readonly body?: unknown;
  readonly signal?: AbortSignal;
  /**
   * Si es true (por defecto), ante un 401 intenta un refresh una sola vez y repite la petición.
   * Login, registro, refresh y aceptar invitación lo desactivan: su 401 es definitivo.
   */
  readonly refreshOnUnauthorized?: boolean;
  /** Tipo aceptado (por defecto JSON). */
  readonly accept?: string;
}

export interface ApiClient {
  /** Petición con respuesta JSON validada con el esquema Zod del contrato. */
  json<S extends z.ZodType>(
    path: string,
    request: BaseRequest & { schema: S },
  ): Promise<z.infer<S>>;
  /** Petición sin cuerpo de respuesta útil (p. ej. 204). */
  send(path: string, request?: BaseRequest): Promise<void>;
  /**
   * Descarga binaria (p. ej. el PDF del informe): exige el tipo esperado para no tratar una
   * página de error como archivo.
   */
  blob(path: string, request: BaseRequest & { accept: string }): Promise<Blob>;
}

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const baseUrl = options.baseUrl ?? '/api/v1';
  const refreshPath = options.refreshPath ?? '/auth/refresh';
  // Envoltura en vez de pasar fetch suelto: evita "Illegal invocation" en navegadores.
  const doFetch: FetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  // Un solo refresh en vuelo: varias peticiones con 401 a la vez comparten el mismo intento,
  // así no se rota el refresh token dos veces (la API lo tomaría como reuso y revocaría la familia).
  let refreshing: Promise<boolean> | null = null;

  function refresh(): Promise<boolean> {
    refreshing ??= doFetch(`${baseUrl}${refreshPath}`, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    })
      .then((response) => response.ok)
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  }

  async function execute(path: string, request: BaseRequest): Promise<Response> {
    if (!path.startsWith('/') || path.startsWith('//')) {
      throw new ApiError('bad_request', 0, 'Invalid API path');
    }
    const hasBody = request.body !== undefined;
    const isForm = typeof FormData !== 'undefined' && request.body instanceof FormData;
    const init: RequestInit = {
      method: request.method ?? (hasBody ? 'POST' : 'GET'),
      credentials: 'same-origin',
      cache: 'no-store',
      // Con FormData no fijamos Content-Type: el navegador añade multipart/form-data con su boundary.
      headers:
        hasBody && !isForm
          ? { Accept: request.accept ?? 'application/json', 'Content-Type': 'application/json' }
          : { Accept: request.accept ?? 'application/json' },
      body: isForm
        ? (request.body as FormData)
        : hasBody
          ? JSON.stringify(request.body)
          : undefined,
      signal: request.signal,
    };

    const call = async () => {
      try {
        return await doFetch(`${baseUrl}${path}`, init);
      } catch (error) {
        // Abortar no es un fallo de red: lo dejamos pasar tal cual.
        if (error instanceof DOMException && error.name === 'AbortError') throw error;
        throw new ApiError('network', 0, 'Network request failed');
      }
    };

    const response = await call();
    if (response.status !== 401 || request.refreshOnUnauthorized === false) {
      return response;
    }
    const refreshed = await refresh();
    return refreshed ? call() : response;
  }

  return {
    async json(path, request) {
      const response = await execute(path, request);
      if (!response.ok) throw await toApiError(response);
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new ApiError('invalid_response', response.status, 'Response is not JSON');
      }
      const parsed = request.schema.safeParse(body);
      if (!parsed.success) {
        throw new ApiError('invalid_response', response.status, 'Response does not match contract');
      }
      return parsed.data;
    },

    async send(path, request = {}) {
      const response = await execute(path, request);
      if (!response.ok) throw await toApiError(response);
    },

    async blob(path, request) {
      const response = await execute(path, request);
      if (!response.ok) throw await toApiError(response);
      const type = response.headers.get('Content-Type') ?? '';
      if (!type.toLowerCase().startsWith(request.accept)) {
        throw new ApiError('invalid_response', response.status, 'Unexpected content type');
      }
      return response.blob();
    },
  };
}

/** Cliente compartido del navegador. */
export const apiClient = createApiClient();
