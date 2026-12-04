import type { CandidateInterview } from '@hiremind/shared';
import { describe, expect, it, vi } from 'vitest';
import { buildConsent, CONSENT_VERSION, initialView, nextFromWelcome } from './consent';
import { CANDIDATE_HOME, exchangeOnce, isCandidateTokenShape, stripTokenFromUrl } from './token';

const interview: CandidateInterview = {
  interviewId: '0b6f3a52-6c0e-4c55-9a0e-6f0f0a2b5d11',
  status: 'INVITED',
  candidateName: 'Ada',
  organizationName: 'Acme',
  jobTitle: 'Backend engineer',
  language: 'es',
  challengeMinutes: 60,
  evaluationMode: 'CHALLENGE',
  behavioralPersona: { name: 'Lucía', avatarUrl: null },
  consentRequired: true,
  linkExpiresAt: '2026-12-10T10:00:00.000Z',
};

describe('consent flow', () => {
  it('starts at the welcome while consent is pending and moves to consent', () => {
    expect(initialView(interview)).toBe('welcome');
    expect(nextFromWelcome(interview)).toBe('consent');
  });

  it('skips consent once given', () => {
    const consented = { ...interview, status: 'CONSENTED' as const, consentRequired: false };
    expect(initialView(consented)).toBe('home');
    expect(nextFromWelcome(consented)).toBe('home');
  });

  it('treats later and terminal statuses separately', () => {
    expect(initialView({ ...interview, status: 'CHALLENGE' })).toBe('home');
    expect(initialView({ ...interview, status: 'CANCELLED' })).toBe('closed');
    expect(initialView({ ...interview, status: 'EXPIRED' })).toBe('closed');
  });

  it('only builds a consent body when the box is checked, with the versioned text', () => {
    expect(buildConsent(false)).toBeNull();
    expect(buildConsent(true)).toEqual({ accepted: true, consentVersion: CONSENT_VERSION });
    expect(CONSENT_VERSION.length).toBeLessThanOrEqual(20);
  });
});

describe('candidate token handling', () => {
  const token = 'x'.repeat(43);

  it('validates the token shape before calling the API', () => {
    expect(isCandidateTokenShape(token)).toBe(true);
    expect(isCandidateTokenShape('short')).toBe(false);
    expect(isCandidateTokenShape('y'.repeat(200))).toBe(false);
  });

  it('replaces /i/<token> with /i keeping the history state', () => {
    const state = { __NA: true };
    const history = { state, replaceState: vi.fn() };
    expect(stripTokenFromUrl(history, { pathname: `/i/${token}`, search: '', hash: '' })).toBe(
      true,
    );
    expect(history.replaceState).toHaveBeenCalledWith(state, '', CANDIDATE_HOME);
  });

  it('also drops a query or hash that could carry the token', () => {
    const history = { state: null, replaceState: vi.fn() };
    expect(stripTokenFromUrl(history, { pathname: '/i', search: `?t=${token}`, hash: '' })).toBe(
      true,
    );
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/i');
  });

  it('does nothing when the URL is already clean', () => {
    const history = { state: null, replaceState: vi.fn() };
    expect(stripTokenFromUrl(history, { pathname: '/i', search: '', hash: '' })).toBe(false);
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it('exchanges a token only once even if asked twice concurrently', async () => {
    const exchange = vi.fn(() => Promise.resolve(interview));
    const t = 'z'.repeat(40);
    const [a, b] = await Promise.all([exchangeOnce(t, exchange), exchangeOnce(t, exchange)]);
    expect(a).toBe(b);
    expect(exchange).toHaveBeenCalledTimes(1);
  });
});
