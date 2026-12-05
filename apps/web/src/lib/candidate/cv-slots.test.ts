import { describe, expect, it } from 'vitest';
import type { CandidateAccountProfile } from '@hiremind/shared';
import { applyCvPlan, importCvSlot, sessionAccountOf } from './cv-slots';

describe('CV slots', () => {
  it('defaults the import slot to the document language, else the account language', () => {
    expect(importCvSlot('es', 'en')).toBe('es');
    expect(importCvSlot('en', 'es')).toBe('en');
    expect(importCvSlot('other', 'en')).toBe('en');
    expect(importCvSlot('other', 'es')).toBe('es');
  });

  it('plans the CV of a one-click apply like the API', () => {
    expect(applyCvPlan([], 'es')).toEqual({ kind: 'none' });
    expect(applyCvPlan(['en'], 'en')).toEqual({ kind: 'match', language: 'en' });
    expect(applyCvPlan(['en'], 'es')).toEqual({ kind: 'fallback', language: 'en' });
    expect(applyCvPlan(['es'], 'en')).toEqual({ kind: 'fallback', language: 'es' });
    expect(applyCvPlan(['es', 'en'], 'en')).toEqual({ kind: 'choice', language: 'en' });
    expect(applyCvPlan(['es', 'en'], 'en', 'es')).toEqual({ kind: 'choice', language: 'es' });
    // Con un solo CV, una elección anterior no cuenta: sale el que existe.
    expect(applyCvPlan(['es'], 'en', 'en')).toEqual({ kind: 'fallback', language: 'es' });
  });

  it('keeps the header session in sync with the CVs of the profile', () => {
    const profile = {
      id: '0190b6b0-0000-7000-8000-000000000009',
      email: 'ana@example.test',
      name: 'Ana',
      locale: 'es',
      cvs: { en: { sizeBytes: 10, uploadedAt: '2026-12-01T00:00:00.000Z' } },
    } as CandidateAccountProfile;
    expect(sessionAccountOf(profile)).toEqual({
      id: profile.id,
      email: 'ana@example.test',
      name: 'Ana',
      locale: 'es',
      hasCv: true,
      cvLanguages: ['en'],
      photoUrl: null,
    });
    expect(sessionAccountOf({ ...profile, cvs: {} }).hasCv).toBe(false);
    // La foto del perfil pasa a la cabecera (menú y riel) sin recargar.
    const photo = {
      url: 'https://storage.test/p.webp?sig=1',
      expiresAt: '2026-12-01T00:15:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    expect(sessionAccountOf({ ...profile, photo }).photoUrl).toBe(photo.url);
  });
});
