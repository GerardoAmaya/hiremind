import { applicationReceivedSchema } from '@hiremind/shared';
import type { ApplyPayload } from '@/lib/api/careers';

/** Resultado del envío: lo que la UI necesita para explicar qué pasó y cómo seguir. */
export type ApplyOutcome =
  | { ok: true }
  | {
      ok: false;
      reason: 'captcha' | 'invalid' | 'file' | 'too_large' | 'gone' | 'rate' | 'network';
    };

export function applyForm(payload: ApplyPayload): FormData {
  const form = new FormData();
  form.append('name', payload.name.trim());
  form.append('email', payload.email.trim());
  if (payload.links.trim()) form.append('links', payload.links.trim());
  if (payload.motivation.trim()) form.append('motivation', payload.motivation.trim());
  form.append('consent', 'true');
  form.append('consentVersion', payload.consentVersion);
  form.append('locale', payload.locale);
  if (payload.turnstileToken) form.append('turnstileToken', payload.turnstileToken);
  form.append('cv', payload.cv);
  return form;
}

export function outcomeFor(status: number, body: unknown): ApplyOutcome {
  if (status === 202 && applicationReceivedSchema.safeParse(body).success) return { ok: true };
  const code =
    typeof body === 'object' && body !== null && 'error' in body ? String(body.error) : '';
  if (code === 'captcha_failed') return { ok: false, reason: 'captcha' };
  if (status === 413) return { ok: false, reason: 'too_large' };
  if (status === 415) return { ok: false, reason: 'file' };
  if (status === 404) return { ok: false, reason: 'gone' };
  if (status === 429) return { ok: false, reason: 'rate' };
  if (status === 400) return { ok: false, reason: 'invalid' };
  return { ok: false, reason: 'network' };
}

/**
 * Envía la aplicación (multipart) por XHR para poder mostrar el avance real de la subida del CV.
 * Mismo origen (/api/v1 → rewrite a la API), sin credenciales de terceros.
 */
export function uploadApplication(
  slug: string,
  jobId: string,
  payload: ApplyPayload,
  onProgress: (fraction: number) => void,
): Promise<ApplyOutcome> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open(
      'POST',
      `/api/v1/careers/${encodeURIComponent(slug)}/jobs/${encodeURIComponent(jobId)}/applications`,
    );
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.responseType = 'text';
    xhr.timeout = 60_000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText) as unknown;
      } catch {
        // Cuerpo vacío o no JSON: decide el estado.
      }
      resolve(outcomeFor(xhr.status, body));
    };
    xhr.onerror = () => {
      resolve({ ok: false, reason: 'network' });
    };
    xhr.ontimeout = () => {
      resolve({ ok: false, reason: 'network' });
    };
    xhr.send(applyForm(payload));
  });
}
