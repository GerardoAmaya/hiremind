import { randomUUID } from 'node:crypto';
import {
  GoogleOidcClient,
  GoogleOidcError,
  type GoogleIdentity,
} from '../auth/google/google-oidc.client.js';

export interface FakeGoogleProfile {
  sub: string;
  email: string;
  emailVerified?: boolean;
  name?: string;
  locale?: string;
  /** Claim `picture` del id_token (URL de la foto de Google). */
  picture?: string;
  /** Nonce que "trae" el id_token. Por defecto, el esperado (token válido). */
  nonce?: string;
}

/**
 * Doble de Google sin red: el `code` de la URL de vuelta elige el perfil. Registra el verificador
 * PKCE y la redirect_uri recibidos para comprobarlos en los tests.
 */
export class FakeGoogleOidcClient extends GoogleOidcClient {
  private readonly profiles = new Map<string, FakeGoogleProfile>();
  readonly exchanges: { code: string; codeVerifier: string; redirectUri: string }[] = [];

  /** Registra un perfil y devuelve el `code` que Google "entregaría" para él. */
  issueCode(profile: FakeGoogleProfile): string {
    const code = `code-${randomUUID()}`;
    this.profiles.set(code, profile);
    return code;
  }

  exchangeCode(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<{ idToken: string }> {
    this.exchanges.push(params);
    if (!this.profiles.has(params.code)) {
      return Promise.reject(new GoogleOidcError('token_status_400'));
    }
    return Promise.resolve({ idToken: params.code });
  }

  verifyIdToken(idToken: string, expectedNonce: string): Promise<GoogleIdentity> {
    const profile = this.profiles.get(idToken);
    if (profile === undefined) return Promise.reject(new GoogleOidcError('invalid_id_token'));
    if (profile.nonce !== undefined && profile.nonce !== expectedNonce) {
      return Promise.reject(new GoogleOidcError('nonce_mismatch'));
    }
    return Promise.resolve({
      sub: profile.sub,
      email: profile.email,
      emailVerified: profile.emailVerified ?? true,
      name: profile.name,
      locale: profile.locale,
      picture: profile.picture,
    });
  }
}

export function googleSubject(): string {
  // `sub` de Google: numérico, hasta 255 caracteres.
  return String(Math.floor(Math.random() * 1e15)) + String(Date.now());
}
