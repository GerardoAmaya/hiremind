import type { GeneratedQaChallenge, RunnerResult } from '@hiremind/shared';
import { generatedQaChallengeSchema } from '@hiremind/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadSampleQaChallenge } from './challenge-samples.js';
import { hiddenTestNames } from './challenge-validation.js';
import {
  applyBugs,
  estimateQaRequestBytes,
  evaluateQaRun,
  QA_REQUEST_MAX_BYTES,
  qaVariants,
  validateGeneratedQaChallenge,
} from './qa-challenge.js';

let sample: GeneratedQaChallenge;

beforeAll(async () => {
  sample = await loadSampleQaChallenge();
});

/** Copia profunda para mutar sin tocar la muestra. */
function clone(): GeneratedQaChallenge {
  return generatedQaChallengeSchema.parse(structuredClone(sample));
}

describe('QA semantic validation', () => {
  it('accepts the runner sample', () => {
    expect(validateGeneratedQaChallenge(sample)).toEqual([]);
  });

  it('rejects a "find" that does not appear or appears more than once', () => {
    const missing = clone();
    const bug = missing.bugs[0];
    if (bug?.replacements[0] === undefined) throw new Error('sample without bugs');
    bug.replacements[0].find = 'this text is not in the file';
    expect(validateGeneratedQaChallenge(missing)).toContainEqual(
      expect.stringMatching(/BUG-1: "find" must appear exactly once .*found none/),
    );

    const repeated = clone();
    const first = repeated.bugs[0]?.replacements[0];
    if (first === undefined) throw new Error('sample without bugs');
    // `return` aparece muchas veces en cualquier archivo de rutas.
    first.find = 'return';
    expect(validateGeneratedQaChallenge(repeated)).toContainEqual(
      expect.stringMatching(/BUG-1: "find" must appear exactly once .*more than one/),
    );
  });

  it('rejects replacements of different bugs that overlap, and no-op replacements', () => {
    const overlapping = clone();
    const [bug1, bug2] = [overlapping.bugs[0], overlapping.bugs[1]];
    const target = bug1?.replacements[0];
    if (bug1 === undefined || bug2 === undefined || target === undefined) throw new Error('bugs');
    // BUG-2 toca un fragmento dentro del texto que reemplaza BUG-1 en el mismo archivo.
    const inner = target.find.slice(1, -1);
    bug2.replacements = [{ path: target.path, find: inner, replace: `${inner} ` }];
    expect(validateGeneratedQaChallenge(overlapping)).toContain(
      `BUG-1 and BUG-2 replace overlapping text in ${target.path}`,
    );

    const noop = clone();
    const replacement = noop.bugs[1]?.replacements[0];
    if (replacement === undefined) throw new Error('sample without bugs');
    replacement.replace = replacement.find;
    expect(validateGeneratedQaChallenge(noop)).toContain(
      `BUG-2: a replacement in ${replacement.path} changes nothing`,
    );
  });

  it('rejects bugs on missing files, stories or criteria and out-of-order keys', () => {
    const broken = clone();
    const [bug1, bug2, bug3] = broken.bugs;
    if (bug1 === undefined || bug2 === undefined || bug3 === undefined) throw new Error('bugs');
    bug1.criterionKey = 'AC-9';
    if (bug2.replacements[0] !== undefined) bug2.replacements[0].path = 'src/missing.ts';
    bug3.key = 'BUG-7';
    const errors = validateGeneratedQaChallenge(broken);
    expect(errors).toContain('BUG-1 points to missing HU-1/AC-9');
    expect(errors).toContain('BUG-2: src/missing.ts is not a reference file');
    expect(errors).toContain('bug 3 must have key BUG-3');
  });

  it('applies the F4 API rules to the reference tests and every criterion needs one', () => {
    const tests = clone();
    const file = tests.referenceTests[0];
    if (file === undefined) throw new Error('sample without tests');
    file.content = file.content
      .replace('process.env.CHALLENGE_BASE_URL', "'http://localhost:3000'")
      .replaceAll("it('[HU-1][AC-1]", "it('HU-1 AC-1");
    const errors = validateGeneratedQaChallenge(tests);
    expect(errors).toContainEqual(expect.stringContaining('must read the base URL'));
    expect(errors).toContainEqual(expect.stringContaining('must not hardcode URLs'));
    expect(errors).toContainEqual(expect.stringContaining('must start with [HU-n][AC-m]'));
    expect(errors).toContain('HU-1/AC-1 has no reference test');
  });

  it('rejects reference files outside src/ and oversized files', () => {
    const paths = clone();
    paths.referenceApp.push({ path: 'tests/cheat.test.ts', content: 'export {};' });
    paths.referenceApp.push({
      path: 'src/huge.ts',
      content: 'x'.repeat(40_000).replace(/x/g, 'ñ'),
    });
    const errors = validateGeneratedQaChallenge(paths);
    expect(errors).toContainEqual(expect.stringContaining('reference file tests/cheat.test.ts'));
    expect(errors).toContain('src/huge.ts is too large');
  });

  it('rejects bugs whose VALIDATE_QA request would exceed the runner limit (14 KiB)', () => {
    expect(estimateQaRequestBytes(sample.bugs)).toBeLessThanOrEqual(QA_REQUEST_MAX_BYTES);
    const big = clone();
    const [first] = big.bugs;
    const [replacement] = first?.replacements ?? [];
    if (replacement === undefined) throw new Error('bug');
    // El reemplazo se repite en su variante y en ALL_BUGS: unos 7 KiB bastan para pasar el tope.
    replacement.replace = `${replacement.replace}\n${'// relleno\n'.repeat(700)}`;
    expect(estimateQaRequestBytes(big.bugs)).toBeGreaterThan(QA_REQUEST_MAX_BYTES);
    expect(validateGeneratedQaChallenge(big)).toContainEqual(
      expect.stringContaining('the bug replacements are too large for the runner'),
    );
  });
});

describe('bug replacements', () => {
  it('builds the app with all bugs from the original content, never the reference', () => {
    const all = applyBugs(sample.referenceApp, sample.bugs);
    const content = (files: typeof all, path: string) =>
      files.find((f) => f.path === path)?.content ?? '';
    for (const r of sample.bugs.flatMap((b) => b.replacements)) {
      expect(content(all, r.path)).toContain(r.replace);
      expect(content(all, r.path)).not.toContain(r.find);
    }
    expect(all.map((f) => f.path)).toEqual(sample.referenceApp.map((f) => f.path));
    // Una sola falla deja intactos los archivos que no toca.
    const one = applyBugs(sample.referenceApp, sample.bugs.slice(0, 1));
    const touched = new Set(sample.bugs[0]?.replacements.map((r) => r.path));
    const untouched = sample.referenceApp.filter((f) => !touched.has(f.path));
    expect(untouched.length).toBeGreaterThan(0);
    for (const f of untouched) expect(content(one, f.path)).toBe(f.content);
  });

  it('sends one variant per bug plus ALL_BUGS', () => {
    const variants = qaVariants(sample.bugs);
    expect(variants.map((v) => v.key)).toEqual([...sample.bugs.map((b) => b.key), 'ALL_BUGS']);
    expect(variants.at(-1)?.replacements).toEqual(sample.bugs.flatMap((b) => b.replacements));
  });
});

describe('VALIDATE_QA evaluation', () => {
  function result(overrides: Partial<RunnerResult> = {}): RunnerResult {
    const names = hiddenTestNames(sample.referenceTests);
    const tests = (failing: (criterion: string) => boolean) =>
      names.map((n) => ({
        ...n,
        status: failing(`${n.storyKey}/${n.criterionKey}`)
          ? ('failed' as const)
          : ('passed' as const),
        durationMs: 1,
      }));
    return {
      runId: '00000000-0000-4000-8000-000000000001',
      outcome: 'completed',
      tests: tests(() => false),
      durationMs: 10,
      logTail: '',
      variants: [
        ...sample.bugs.map((b) => ({
          key: b.key,
          outcome: 'completed' as const,
          tests: tests((c) => c === `${b.storyKey}/${b.criterionKey}`),
        })),
        { key: 'ALL_BUGS', outcome: 'completed' as const, tests: tests(() => true) },
      ],
      ...overrides,
    };
  }
  const expected = () => hiddenTestNames(sample.referenceTests);
  const keys = () => sample.bugs.map((b) => b.key);

  it('is ok when the reference passes, every bug is detected and ALL_BUGS starts', () => {
    const evaluation = evaluateQaRun(result(), expected(), keys());
    expect(evaluation.ok).toBe(true);
    expect(evaluation.detection).toEqual(Object.fromEntries(keys().map((k) => [k, true])));
  });

  it('flags an undetected bug, a crashing bug, a missing variant and ALL_BUGS start_failed', () => {
    const base = result();
    const variants = (base.variants ?? [])
      .map((v) => {
        if (v.key === 'BUG-1')
          return { ...v, tests: v.tests.map((t) => ({ ...t, status: 'passed' as const })) };
        if (v.key === 'BUG-2')
          return { ...v, outcome: 'error' as const, errorCode: 'start_failed' as const, tests: [] };
        if (v.key === 'ALL_BUGS')
          return { ...v, outcome: 'error' as const, errorCode: 'start_failed' as const, tests: [] };
        return v;
      })
      .filter((v) => v.key !== 'BUG-4');
    const evaluation = evaluateQaRun({ ...base, variants }, expected(), keys());
    expect(evaluation.ok).toBe(false);
    expect(evaluation.detection).toMatchObject({ 'BUG-1': false, 'BUG-2': false, 'BUG-3': true });
    expect(evaluation.problems).toEqual(
      expect.arrayContaining([
        'BUG-1: no reference test fails with this bug applied (it is not detectable)',
        expect.stringContaining('BUG-2: the app with only this bug did not run'),
        'BUG-4: the runner did not report this variant',
        'ALL_BUGS: the app with every bug applied does not start',
      ]),
    );
  });

  it('flags a reference that fails or did not run every test', () => {
    const base = result();
    const [first, ...rest] = base.tests;
    if (first === undefined) throw new Error('no tests');
    const evaluation = evaluateQaRun(
      {
        ...base,
        tests: [{ ...first, status: 'failed', message: 'expected 201' }, ...rest.slice(1)],
      },
      expected(),
      keys(),
    );
    expect(evaluation.ok).toBe(false);
    expect(evaluation.problems).toContainEqual(expect.stringContaining('reference app fails'));
    expect(evaluation.problems).toContainEqual(
      expect.stringContaining('reference test did not run'),
    );
  });

  it('ALL_BUGS timing out is not start_failed: only a failed start blocks it', () => {
    const base = result();
    const variants = (base.variants ?? []).map((v) =>
      v.key === 'ALL_BUGS' ? { ...v, outcome: 'error' as const, errorCode: 'timeout' as const } : v,
    );
    expect(evaluateQaRun({ ...base, variants }, expected(), keys()).ok).toBe(true);
  });
});
