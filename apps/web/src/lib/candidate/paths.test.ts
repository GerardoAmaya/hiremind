import { describe, expect, it } from 'vitest';
import { CANDIDATE_ACCOUNT_CONSENT_VERSION } from '@hiremind/shared';
import { candidateGoogleHref } from '@/lib/api/candidate-account';
import { candidateSignInRedirectFor, initialsOf, signInHref } from './paths';

describe('candidate paths', () => {
  it('keeps only careers or candidate return paths', () => {
    expect(signInHref('/careers/acme/1')).toBe('/candidate/sign-in?returnTo=%2Fcareers%2Facme%2F1');
    expect(signInHref('/app/jobs')).toBe('/candidate/sign-in');
    expect(signInHref('https://evil.test')).toBe('/candidate/sign-in');
    expect(signInHref(null)).toBe('/candidate/sign-in');
  });

  it('redirects private pages only when no candidate cookie is present', () => {
    const none = () => false;
    expect(candidateSignInRedirectFor('/candidate/profile', none)).toBe(
      '/candidate/sign-in?returnTo=%2Fcandidate%2Fprofile',
    );
    expect(candidateSignInRedirectFor('/candidate/applications', none)).not.toBeNull();
    expect(candidateSignInRedirectFor('/candidate/sign-in', none)).toBeNull();
    expect(candidateSignInRedirectFor('/careers/acme', none)).toBeNull();
    expect(
      candidateSignInRedirectFor('/candidate/profile', (name) => name === 'hm_cah'),
    ).toBeNull();
    // La sesión de entrevista (hm_cs) es otro reino: no cuenta como pista de la cuenta.
    expect(
      candidateSignInRedirectFor('/candidate/profile', (name) => name === 'hm_cs'),
    ).not.toBeNull();
    // Una sesión de empresa no abre la cuenta de candidato.
    expect(
      candidateSignInRedirectFor('/candidate/profile', (name) => name === 'hm_at'),
    ).not.toBeNull();
  });

  it('builds initials', () => {
    expect(initialsOf('Ana María Pérez')).toBe('AP');
    expect(initialsOf('ana')).toBe('A');
    expect(initialsOf('   ')).toBe('?');
  });

  it('sends consent to Google only when the box is checked', () => {
    const without = new URL(candidateGoogleHref({ consent: false, locale: 'es' }), 'http://x.test');
    expect(without.pathname).toBe('/api/v1/candidate-auth/google/start');
    expect(without.searchParams.has('consent')).toBe(false);
    const withConsent = new URL(
      candidateGoogleHref({ consent: true, locale: 'en', returnTo: '/careers/acme/1' }),
      'http://x.test',
    );
    expect(withConsent.searchParams.get('consent')).toBe(CANDIDATE_ACCOUNT_CONSENT_VERSION);
    expect(withConsent.searchParams.get('returnTo')).toBe('/careers/acme/1');
    expect(
      new URL(
        candidateGoogleHref({ consent: true, locale: 'es', returnTo: '//evil.test' }),
        'http://x.test',
      ).searchParams.has('returnTo'),
    ).toBe(false);
  });
});
