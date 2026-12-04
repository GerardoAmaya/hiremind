/**
 * Cloudflare Turnstile (capa gratuita) para el botón del demo. Solo se carga si hay site key
 * pública y recién cuando el visitante pulsa el botón: no pesa en la carga de la landing.
 * La CSP lo permite así: 'strict-dynamic' acepta el script que inyecta nuestro código con nonce y
 * `frame-src` abre solo challenges.cloudflare.com cuando la clave está configurada (proxy.ts).
 */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
const SCRIPT_SRC = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`;

interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      size: 'flexible' | 'compact' | 'normal';
      appearance: 'interaction-only';
      callback: (token: string) => void;
      'error-callback': () => void;
      'expired-callback': () => void;
    },
  ): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

function loadScript(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => {
      if (window.turnstile) resolve(window.turnstile);
      else reject(new Error('turnstile unavailable'));
    };
    script.onerror = () => {
      loading = null;
      reject(new Error('turnstile failed to load'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Pide un token de Turnstile (modo "solo si hace falta interacción"). Rechaza a los 30 s o si el
 * desafío falla; quien llama decide si intentar el demo sin token (la API responde captcha_failed).
 */
export async function getTurnstileToken(siteKey: string, container: HTMLElement): Promise<string> {
  const api = await loadScript();
  return new Promise<string>((resolve, reject) => {
    let widgetId = '';
    const timer = setTimeout(() => {
      finish(() => {
        reject(new Error('turnstile timeout'));
      });
    }, 30_000);
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      if (widgetId) api.remove(widgetId);
      settle();
    };
    widgetId = api.render(container, {
      sitekey: siteKey,
      size: 'flexible',
      appearance: 'interaction-only',
      callback: (token) => {
        finish(() => {
          resolve(token);
        });
      },
      'error-callback': () => {
        finish(() => {
          reject(new Error('turnstile error'));
        });
      },
      'expired-callback': () => {
        finish(() => {
          reject(new Error('turnstile expired'));
        });
      },
    });
  });
}
