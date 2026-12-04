import { describe, expect, it, vi } from 'vitest';
import { buildJobDraftRequest } from '../../prompts/job-draft.js';
import { routesForProviders } from './factory.js';
import { FakeProvider, type FakeStep } from './fake.js';
import { createAiService, type AiServiceOptions } from './service.js';
import { AiError, type AiCallRecord, type AiCallRecorder } from './types.js';

const VALID_DRAFT = {
  title: 'Backend Engineer',
  description: 'Build and run our APIs.',
  level: 'MID',
  stack: ['TypeScript', 'PostgreSQL'],
  template: 'API',
};

const request = buildJobDraftRequest({ brief: 'Need a backend dev with Node', language: 'en' });
const ctx = { organizationId: 'org-1' };

class MemoryRecorder implements AiCallRecorder {
  readonly calls: AiCallRecord[] = [];
  constructor(public spent = 0) {}
  record(call: AiCallRecord): Promise<void> {
    this.calls.push(call);
    return Promise.resolve();
  }
  monthToDateCostUsd(): Promise<number> {
    return Promise.resolve(this.spent);
  }
}

function setup(
  script: FakeStep[],
  overrides: Partial<AiServiceOptions> = {},
  fallbackScript?: FakeStep[],
) {
  const gemini = new FakeProvider({ id: 'gemini', model: 'gemini-test', script });
  const anthropic = fallbackScript
    ? new FakeProvider({ id: 'anthropic', model: 'claude-opus-5-5', script: fallbackScript })
    : undefined;
  const recorder = new MemoryRecorder();
  const logger = { warn: vi.fn() };
  const service = createAiService({
    providers: anthropic ? { gemini, anthropic } : { gemini },
    recorder,
    monthlyBudgetUsd: 10,
    logger,
    ...overrides,
  });
  return { service, gemini, anthropic, recorder, logger };
}

async function expectAiError(promise: Promise<unknown>, code: AiError['code']): Promise<void> {
  const error: unknown = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AiError);
  expect((error as AiError).code).toBe(code);
}

describe('createAiService: router', () => {
  it('routes both tasks to gemini by default', async () => {
    const { service, gemini } = setup([{ data: VALID_DRAFT }]);
    await expect(service.run(request, ctx)).resolves.toEqual(VALID_DRAFT);
    expect(gemini.calls).toHaveLength(1);
  });

  it('honours a configured route', async () => {
    const { service, gemini, anthropic } = setup(
      [{ data: VALID_DRAFT }],
      { routes: { job_draft: { provider: 'anthropic' } } },
      [{ data: VALID_DRAFT }],
    );
    await service.run(request, ctx);
    expect(anthropic?.calls).toHaveLength(1);
    expect(gemini.calls).toHaveLength(0);
  });

  it('rejects a route to a missing provider', () => {
    expect(() =>
      createAiService({
        providers: {},
        recorder: new MemoryRecorder(),
        monthlyBudgetUsd: 1,
      }),
    ).toThrow(/missing provider/);
  });

  it('rejects a non-positive budget', () => {
    expect(() => setup([{ data: VALID_DRAFT }], { monthlyBudgetUsd: 0 })).toThrow(
      /monthlyBudgetUsd/,
    );
  });
});

describe('createAiService: validation and retries', () => {
  it('retries when the output does not match the schema', async () => {
    const { service, gemini, recorder } = setup([
      { data: { title: 'x' } },
      { error: 'invalid_output' },
      { data: VALID_DRAFT },
    ]);
    await expect(service.run(request, ctx)).resolves.toEqual(VALID_DRAFT);
    expect(gemini.calls).toHaveLength(3);
    expect(recorder.calls.map((c) => c.errorCode)).toEqual([
      'invalid_output',
      'invalid_output',
      null,
    ]);
  });

  it('fails with invalid_output after 2 extra attempts', async () => {
    const { service, gemini } = setup([{ data: { nope: true } }]);
    await expectAiError(service.run(request, ctx), 'invalid_output');
    expect(gemini.calls).toHaveLength(3);
  });

  it('lets a request opt out of invalid-output retries', async () => {
    const { service, gemini } = setup([{ data: { nope: true } }]);
    await expectAiError(
      service.run({ ...request, maxInvalidOutputRetries: 0 }, ctx),
      'invalid_output',
    );
    expect(gemini.calls).toHaveLength(1);
  });

  it('respects a custom retry count', async () => {
    const { service, gemini } = setup([{ error: 'invalid_output' }], {
      maxInvalidOutputRetries: 0,
    });
    await expectAiError(service.run(request, ctx), 'invalid_output');
    expect(gemini.calls).toHaveLength(1);
  });

  it('maps provider failures to controlled errors without retrying', async () => {
    const { service, gemini } = setup([{ error: 'unavailable' }]);
    await expectAiError(service.run(request, ctx), 'provider_unavailable');
    expect(gemini.calls).toHaveLength(1);
  });

  it('times out a provider that does not answer', async () => {
    const { service, recorder } = setup([{ hang: true }], { timeoutMs: 20 });
    await expectAiError(service.run(request, ctx), 'timeout');
    expect(recorder.calls[0]?.errorCode).toBe('timeout');
  });
});

describe('createAiService: monthly budget', () => {
  it('blocks the call at 100% without calling the provider', async () => {
    const { service, gemini, recorder } = setup([{ data: VALID_DRAFT }]);
    recorder.spent = 10;
    await expectAiError(service.run(request, ctx), 'budget_exceeded');
    expect(gemini.calls).toHaveLength(0);
  });

  it('warns once at 80% and still answers', async () => {
    const { service, recorder, logger } = setup([{ data: VALID_DRAFT }]);
    recorder.spent = 8.5;
    await service.run(request, ctx);
    await service.run(request, ctx);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('AI monthly budget at 85% of the limit');
  });

  it('does not warn below 80%', async () => {
    const { service, recorder, logger } = setup([{ data: VALID_DRAFT }]);
    recorder.spent = 7.9;
    await service.run(request, ctx);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('fails closed when the spend cannot be read', async () => {
    const { service, recorder, gemini } = setup([{ data: VALID_DRAFT }]);
    recorder.monthToDateCostUsd = () => Promise.reject(new Error('db down'));
    await expectAiError(service.run(request, ctx), 'provider_unavailable');
    expect(gemini.calls).toHaveLength(0);
  });
});

describe('createAiService: circuit breaker', () => {
  it('opens on 429 and throws quota_exceeded when there is no fallback', async () => {
    let now = 1_000;
    const { service, gemini } = setup([{ error: 'rate_limited' }, { data: VALID_DRAFT }], {
      now: () => now,
      circuitBreakerCooldownMs: 5_000,
    });
    await expectAiError(service.run(request, ctx), 'quota_exceeded');
    expect(service.isOpen('gemini')).toBe(true);

    // Mientras está abierto no se llama al proveedor.
    await expectAiError(service.run(request, ctx), 'quota_exceeded');
    expect(gemini.calls).toHaveLength(1);

    // Pasado el cooldown se vuelve a intentar.
    now += 5_000;
    await expect(service.run(request, ctx)).resolves.toEqual(VALID_DRAFT);
    expect(gemini.calls).toHaveLength(2);
  });

  it('uses the fallback provider on 429 and while the breaker is open', async () => {
    const { service, gemini, anthropic, recorder } = setup(
      [{ error: 'rate_limited' }],
      { routes: { job_draft: { provider: 'gemini', fallback: 'anthropic' } } },
      [{ data: VALID_DRAFT }],
    );
    await expect(service.run(request, ctx)).resolves.toEqual(VALID_DRAFT);
    await expect(service.run(request, ctx)).resolves.toEqual(VALID_DRAFT);
    expect(gemini.calls).toHaveLength(1);
    expect(anthropic?.calls).toHaveLength(2);
    expect(recorder.calls.map((c) => [c.provider, c.success])).toEqual([
      ['gemini', false],
      ['anthropic', true],
      ['anthropic', true],
    ]);
    expect(recorder.calls[0]?.errorCode).toBe('quota_exceeded');
  });

  it('throws quota_exceeded when primary and fallback are both rate limited', async () => {
    const { service } = setup(
      [{ error: 'rate_limited' }],
      { routes: { job_draft: { provider: 'gemini', fallback: 'anthropic' } } },
      [{ error: 'rate_limited' }],
    );
    await expectAiError(service.run(request, ctx), 'quota_exceeded');
    expect(service.isOpen('gemini')).toBe(true);
    expect(service.isOpen('anthropic')).toBe(true);
  });
});

describe('createAiService: recording', () => {
  it('records successful calls with tokens, promptRef and cost', async () => {
    const { service, recorder } = setup(
      [{ data: VALID_DRAFT }],
      { routes: { job_draft: { provider: 'anthropic' } } },
      [{ data: VALID_DRAFT, usage: { inputTokens: 1_000_000, outputTokens: 100_000 } }],
    );
    await service.run(request, ctx);
    expect(recorder.calls).toEqual([
      expect.objectContaining({
        organizationId: 'org-1',
        task: 'job_draft',
        provider: 'anthropic',
        model: 'claude-opus-5-5',
        promptRef: 'job-draft@3',
        inputTokens: 1_000_000,
        outputTokens: 100_000,
        costUsd: 6,
        success: true,
        errorCode: null,
      }),
    ]);
    expect(recorder.calls[0]?.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('records failed calls and gemini costs nothing', async () => {
    const { service, recorder } = setup([{ error: 'unavailable' }]);
    await service.run(request, ctx).catch(() => undefined);
    expect(recorder.calls).toEqual([
      expect.objectContaining({
        provider: 'gemini',
        success: false,
        errorCode: 'provider_unavailable',
        costUsd: 0,
      }),
    ]);
  });

  it('passes the correlation id to the recorder (F5)', async () => {
    const { service, recorder } = setup([{ data: VALID_DRAFT }]);
    await service.run(request, { organizationId: 'org-1', correlationId: 'grade:abc' });
    await service.run(request, ctx);
    expect(recorder.calls.map((c) => c.correlationId)).toEqual(['grade:abc', null]);
  });

  it('keeps answering when the recorder fails, with a generic warning', async () => {
    const { service, recorder, logger } = setup([{ data: VALID_DRAFT }]);
    recorder.record = () => Promise.reject(new Error('db down'));
    await expect(service.run(request, ctx)).resolves.toEqual(VALID_DRAFT);
    expect(logger.warn).toHaveBeenCalledWith('Failed to record AI call');
  });

  it('never exposes provider details in the error message', async () => {
    const { service } = setup([{ error: 'unavailable' }]);
    const error = (await service.run(request, ctx).catch((e: unknown) => e)) as AiError;
    expect(error.message).toBe('AI provider unavailable');
  });
});

describe('createAiService: runDetailed and per-task options (F3)', () => {
  it('reports which provider and model answered, including the fallback', async () => {
    const { service } = setup(
      [{ data: VALID_DRAFT }],
      { routes: { job_draft: { provider: 'anthropic', fallback: 'gemini' } } },
      [{ error: 'rate_limited' }],
    );
    await expect(service.runDetailed(request, ctx)).resolves.toEqual({
      data: VALID_DRAFT,
      provider: 'gemini',
      model: 'gemini-test',
    });
  });

  it('lets a task extend the timeout but never shorten it', async () => {
    const { service } = setup([{ hang: true }], { timeoutMs: 20 });
    const started = Date.now();
    await expectAiError(service.run({ ...request, timeoutMs: 80 }, ctx), 'timeout');
    expect(Date.now() - started).toBeGreaterThanOrEqual(70);
    const fast = setup([{ hang: true }], { timeoutMs: 20 });
    await expectAiError(fast.service.run({ ...request, timeoutMs: 1 }, ctx), 'timeout');
  });
});

describe('routesForProviders', () => {
  const gemini = new FakeProvider({ id: 'gemini', script: [{ data: {} }] });
  const anthropic = new FakeProvider({ id: 'anthropic', script: [{ data: {} }] });

  it('sends the behavioral evaluation and challenge generation to Claude with Gemini as fallback', () => {
    expect(routesForProviders({ gemini, anthropic })).toEqual({
      behavioral_eval: { provider: 'anthropic', fallback: 'gemini' },
      challenge_gen: { provider: 'anthropic', fallback: 'gemini' },
      challenge_gen_qa: { provider: 'anthropic', fallback: 'gemini' },
      challenge_gen_product: { provider: 'anthropic', fallback: 'gemini' },
      challenge_gen_accounting: { provider: 'anthropic', fallback: 'gemini' },
      challenge_gen_audit: { provider: 'anthropic', fallback: 'gemini' },
      challenge_gen_hr: { provider: 'anthropic', fallback: 'gemini' },
      challenge_gen_org_repo: { provider: 'anthropic', fallback: 'gemini' },
      code_review: { provider: 'anthropic', fallback: 'gemini' },
      grade_product: { provider: 'anthropic', fallback: 'gemini' },
      grade_hr: { provider: 'anthropic', fallback: 'gemini' },
      grade_case_writing: { provider: 'anthropic', fallback: 'gemini' },
      match_bug_report: { provider: 'anthropic', fallback: 'gemini' },
      defense_bank: { provider: 'anthropic', fallback: 'gemini' },
      defense_eval: { provider: 'anthropic', fallback: 'gemini' },
      technical_questions: { provider: 'anthropic', fallback: 'gemini' },
      technical_eval: { provider: 'anthropic', fallback: 'gemini' },
      report_verdict: { provider: 'anthropic', fallback: 'gemini' },
      candidate_feedback: { provider: 'anthropic', fallback: 'gemini' },
    });
    expect(routesForProviders({ anthropic })).toEqual({
      behavioral_eval: { provider: 'anthropic' },
      challenge_gen: { provider: 'anthropic' },
      challenge_gen_qa: { provider: 'anthropic' },
      challenge_gen_product: { provider: 'anthropic' },
      challenge_gen_accounting: { provider: 'anthropic' },
      challenge_gen_audit: { provider: 'anthropic' },
      challenge_gen_hr: { provider: 'anthropic' },
      challenge_gen_org_repo: { provider: 'anthropic' },
      code_review: { provider: 'anthropic' },
      grade_product: { provider: 'anthropic' },
      grade_hr: { provider: 'anthropic' },
      grade_case_writing: { provider: 'anthropic' },
      match_bug_report: { provider: 'anthropic' },
      defense_bank: { provider: 'anthropic' },
      defense_eval: { provider: 'anthropic' },
      technical_questions: { provider: 'anthropic' },
      technical_eval: { provider: 'anthropic' },
      report_verdict: { provider: 'anthropic' },
      candidate_feedback: { provider: 'anthropic' },
    });
  });

  it('keeps every task on Gemini without a Claude key', () => {
    expect(routesForProviders({ gemini })).toEqual({});
  });
});
