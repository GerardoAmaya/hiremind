import { googleErrorCodeSchema } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import { googleErrorKey, googleStartHref, isGoogleEnabled } from './google';

describe('google sign-in (web)', () => {
  it('shows the button only when the API reports Google as enabled', () => {
    expect(isGoogleEnabled({ google: true })).toBe(true);
    expect(isGoogleEnabled({ google: false })).toBe(false);
    expect(isGoogleEnabled({ google: 'true' })).toBe(false);
    expect(isGoogleEnabled(null)).toBe(false);
    expect(isGoogleEnabled(undefined)).toBe(false);
  });

  it('builds the start link per intent and drops unsafe return paths', () => {
    expect(googleStartHref({ intent: 'login' })).toBe('/api/v1/auth/google/start?intent=login');
    expect(googleStartHref({ intent: 'login', returnTo: '/app/jobs?tab=open' })).toBe(
      '/api/v1/auth/google/start?intent=login&returnTo=%2Fapp%2Fjobs%3Ftab%3Dopen',
    );
    expect(googleStartHref({ intent: 'login', returnTo: '//evil.com' })).toBe(
      '/api/v1/auth/google/start?intent=login',
    );
    expect(googleStartHref({ intent: 'invite', invite: 'abc_DEF-123' })).toBe(
      '/api/v1/auth/google/start?intent=invite&invite=abc_DEF-123',
    );
    // El token de invitación nunca viaja en otros intents.
    expect(googleStartHref({ intent: 'register', invite: 'abc' })).toBe(
      '/api/v1/auth/google/start?intent=register',
    );
  });

  it('maps only known ?error= codes', () => {
    expect(googleErrorKey('google_cancelled')).toBe('google_cancelled');
    expect(googleErrorKey(['google_state', 'x'])).toBe('google_state');
    expect(googleErrorKey('<img src=x>')).toBeNull();
    expect(googleErrorKey(undefined)).toBeNull();
  });

  it('every error code has a message in es and en', () => {
    for (const code of googleErrorCodeSchema.options) {
      expect(es.google.errors[code]).toBeTruthy();
      expect(en.google.errors[code]).toBeTruthy();
    }
  });
});
