import { CV_MAX_BYTES } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { backoffDelays } from './backoff';
import { checkCvFile, formatBytes, validateCvFile } from './cv-file';
import { canCancel, canResend, laneOf, safeDevLink } from './status';
import { balanceWeights, checkWeights, parseWeight, setWeight, sumWeights } from './weights';

describe('weights', () => {
  const base = { behavioral: 20, tests: 30, review: 25, defense: 25 };

  it('accepts the plan defaults (sum 100)', () => {
    expect(sumWeights(base)).toBe(100);
    expect(checkWeights(base)).toEqual({ ok: true, total: 100 });
  });

  it('reports under and over with the running total', () => {
    expect(checkWeights(setWeight(base, 'tests', 20))).toEqual({
      ok: false,
      total: 90,
      reason: 'under',
    });
    expect(checkWeights(setWeight(base, 'tests', 45))).toEqual({
      ok: false,
      total: 115,
      reason: 'over',
    });
  });

  it('flags non-integer or out-of-range values as invalid', () => {
    expect(checkWeights({ ...base, behavioral: 19.5, tests: 30.5 })).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
  });

  it('parses typed input into a clamped integer', () => {
    expect(parseWeight('')).toBe(0);
    expect(parseWeight('abc')).toBe(0);
    expect(parseWeight('140')).toBe(100);
    expect(parseWeight('-3')).toBe(0);
    expect(parseWeight('33')).toBe(33);
  });

  it('setWeight clamps and rounds', () => {
    expect(setWeight(base, 'review', 101).review).toBe(100);
    expect(setWeight(base, 'review', 12.6).review).toBe(13);
  });

  it('balances by moving the difference into the last other round', () => {
    const edited = setWeight(base, 'behavioral', 30);
    expect(balanceWeights(edited, 'behavioral')).toEqual({
      behavioral: 30,
      tests: 30,
      review: 25,
      defense: 15,
    });
    // Editando la última ronda, el ajuste cae en la anterior.
    expect(balanceWeights(setWeight(base, 'defense', 35), 'defense')).toMatchObject({
      review: 15,
      defense: 35,
    });
  });

  it('refuses to balance when the remainder does not fit', () => {
    expect(
      balanceWeights({ behavioral: 90, tests: 30, review: 0, defense: 0 }, 'behavioral'),
    ).toBeNull();
  });
});

function fakeFile(bytes: number[] | number, name = 'cv.pdf', type = 'application/pdf') {
  const content = typeof bytes === 'number' ? new Uint8Array(bytes) : new Uint8Array(bytes);
  return new File([content], name, { type });
}

const PDF = [...'%PDF-1.7\n'].map((c) => c.charCodeAt(0));

describe('CV file validation', () => {
  it('accepts a small PDF with the %PDF- signature', async () => {
    const file = fakeFile(PDF);
    expect(checkCvFile(file)).toBeNull();
    await expect(validateCvFile(file)).resolves.toBeNull();
  });

  it('rejects empty files and non-PDF types', () => {
    expect(checkCvFile(fakeFile([]))).toBe('empty');
    expect(checkCvFile(fakeFile(PDF, 'cv.docx', 'application/msword'))).toBe('type');
    expect(checkCvFile(fakeFile(PDF, 'cv.png', 'image/png'))).toBe('type');
  });

  it('accepts a .pdf name when the browser reports no MIME type', () => {
    expect(checkCvFile(fakeFile(PDF, 'CV.PDF', ''))).toBeNull();
    expect(checkCvFile(fakeFile(PDF, 'cv.txt', ''))).toBe('type');
  });

  it('enforces CV_MAX_BYTES (limit inclusive)', () => {
    expect(
      checkCvFile({
        name: 'cv.pdf',
        type: 'application/pdf',
        size: CV_MAX_BYTES,
        slice: () => new Blob(),
      }),
    ).toBeNull();
    expect(
      checkCvFile({
        name: 'cv.pdf',
        type: 'application/pdf',
        size: CV_MAX_BYTES + 1,
        slice: () => new Blob(),
      }),
    ).toBe('size');
  });

  it('rejects a renamed file without the PDF signature', async () => {
    const exe = fakeFile([0x4d, 0x5a, 0x90, 0x00, 0x03], 'cv.pdf');
    await expect(validateCvFile(exe)).resolves.toBe('signature');
  });

  it('formats sizes', () => {
    expect(formatBytes(512 * 1024, 'en')).toBe('512 KB');
    expect(formatBytes(CV_MAX_BYTES, 'en')).toBe('5 MB');
  });
});

describe('backoffDelays', () => {
  it('doubles up to the cap and stops within the budget', () => {
    const delays = backoffDelays();
    expect(delays.slice(0, 5)).toEqual([1000, 2000, 4000, 8000, 15_000]);
    expect(delays.every((d) => d <= 15_000)).toBe(true);
    expect(delays.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(120_000);
  });

  it('honours custom budgets', () => {
    expect(backoffDelays({ initialMs: 500, budgetMs: 2000 })).toEqual([500, 1000]);
  });
});

describe('interview status helpers', () => {
  it('groups statuses into lanes', () => {
    expect(laneOf('INVITED')).toBe('invited');
    expect(laneOf('GRADING')).toBe('inProgress');
    expect(laneOf('CANCELLED')).toBe('closed');
    expect(laneOf('EXPIRED')).toBe('closed');
  });

  it('allows cancel on non-terminal and resend only before the behavioral round', () => {
    expect(canCancel('INVITED')).toBe(true);
    expect(canCancel('CHALLENGE')).toBe(true);
    expect(canCancel('COMPLETED')).toBe(false);
    expect(canResend('CONSENTED')).toBe(true);
    expect(canResend('BEHAVIORAL')).toBe(false);
    expect(canResend('CANCELLED')).toBe(false);
  });

  it('only renders safe dev links to the candidate area', () => {
    const token = 'a'.repeat(43);
    expect(safeDevLink(`/i/${token}`)).toBe(`/i/${token}`);
    expect(safeDevLink(`http://localhost:3000/i/${token}`)).toBe(
      `http://localhost:3000/i/${token}`,
    );
    expect(safeDevLink('javascript:alert(1)')).toBeNull();
    expect(safeDevLink('https://evil.example/login')).toBeNull();
    expect(safeDevLink(undefined)).toBeNull();
  });
});
