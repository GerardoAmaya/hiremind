import { voiceCompleteRequestSchema, type VoiceRedeemDefense } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoiceConnectionHandler, type ClientSocket } from '../gateway/connection-handler.js';
import {
  FakeEncoder,
  FakeInternalApi,
  FakeStore,
  FakeVoiceProvider,
  redeemResponse,
  VALID_TICKET,
} from '../gateway/fakes.test-utils.js';
import { script, ScriptedVoiceProvider } from '../gateway/scripted-provider.js';
import { VoiceEngineSelector } from '../engine/engine-selector.js';
import { checkHighlight } from './highlight-guard.js';

const CODE_DEFENSE: VoiceRedeemDefense = {
  mode: 'code',
  questions: [
    { id: 'q2', anchor: { kind: 'code', path: 'src/routes/tasks.ts', startLine: 10, endLine: 20 } },
    { id: 'q4', anchor: { kind: 'code', path: 'src/tasks/store.ts', startLine: 1, endLine: 12 } },
  ],
  files: [
    { path: 'src/routes/tasks.ts', lines: 80 },
    { path: 'src/tasks/store.ts', lines: 30 },
  ],
  refs: [],
};

const EVIDENCE_DEFENSE: VoiceRedeemDefense = {
  mode: 'evidence',
  questions: [{ id: 'q1', anchor: { kind: 'evidence', ref: 'mvp' } }],
  files: [],
  refs: ['mvp', 'story-1'],
};

const args = (overrides: Record<string, unknown> = {}) => ({
  questionId: 'q2',
  path: 'src/routes/tasks.ts',
  startLine: 12,
  endLine: 15,
  ...overrides,
});

describe('checkHighlight (show_code whitelist)', () => {
  it('accepts a range inside the anchor of that question', () => {
    expect(checkHighlight('show_code', args(), CODE_DEFENSE)).toEqual({
      ok: true,
      highlight: {
        kind: 'code',
        questionId: 'q2',
        path: 'src/routes/tasks.ts',
        startLine: 12,
        endLine: 15,
      },
    });
  });

  it('rejects a path outside the snapshot', () => {
    for (const path of ['src/secret.ts', '../../etc/passwd', '/src/routes/tasks.ts', '.env']) {
      const decision = checkHighlight('show_code', args({ path }), CODE_DEFENSE);
      expect(decision.ok).toBe(false);
    }
    expect(checkHighlight('show_code', args({ path: 'src/secret.ts' }), CODE_DEFENSE)).toEqual({
      ok: false,
      reason: 'path_not_in_snapshot',
    });
  });

  it('rejects a range outside the anchor of the question', () => {
    expect(checkHighlight('show_code', args({ startLine: 9 }), CODE_DEFENSE)).toEqual({
      ok: false,
      reason: 'range_outside_anchor',
    });
    expect(checkHighlight('show_code', args({ endLine: 21 }), CODE_DEFENSE)).toEqual({
      ok: false,
      reason: 'range_outside_anchor',
    });
  });

  it('allows another snapshot file only within its lines', () => {
    expect(
      checkHighlight(
        'show_code',
        args({ path: 'src/tasks/store.ts', startLine: 20, endLine: 30 }),
        CODE_DEFENSE,
      ).ok,
    ).toBe(true);
    expect(
      checkHighlight(
        'show_code',
        args({ path: 'src/tasks/store.ts', startLine: 25, endLine: 31 }),
        CODE_DEFENSE,
      ),
    ).toEqual({ ok: false, reason: 'range_outside_file' });
  });

  it('rejects unknown questions, malformed or extra arguments and the wrong tool', () => {
    expect(checkHighlight('show_code', args({ questionId: 'q7' }), CODE_DEFENSE)).toEqual({
      ok: false,
      reason: 'unknown_question',
    });
    expect(checkHighlight('show_code', args({ startLine: '12' }), CODE_DEFENSE)).toEqual({
      ok: false,
      reason: 'invalid_arguments',
    });
    expect(checkHighlight('show_code', args({ url: 'https://evil.test' }), CODE_DEFENSE).ok).toBe(
      false,
    );
    expect(checkHighlight('show_code', undefined, CODE_DEFENSE).ok).toBe(false);
    expect(checkHighlight('show_evidence', { questionId: 'q2', ref: 'mvp' }, CODE_DEFENSE)).toEqual(
      {
        ok: false,
        reason: 'wrong_tool_for_mode',
      },
    );
  });

  it('show_evidence accepts the anchor ref or an allowed section, nothing else', () => {
    expect(
      checkHighlight('show_evidence', { questionId: 'q1', ref: 'mvp' }, EVIDENCE_DEFENSE).ok,
    ).toBe(true);
    expect(
      checkHighlight('show_evidence', { questionId: 'q1', ref: 'story-1' }, EVIDENCE_DEFENSE).ok,
    ).toBe(true);
    expect(
      checkHighlight('show_evidence', { questionId: 'q1', ref: 'risks' }, EVIDENCE_DEFENSE),
    ).toEqual({
      ok: false,
      reason: 'ref_not_allowed',
    });
  });
});

class FakeSocket implements ClientSocket {
  readonly sent: (string | Buffer)[] = [];
  closedWith: { code?: number | undefined; reason?: string | undefined } | undefined;
  send(data: string | Buffer): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    this.closedWith = { code, reason };
  }
  ofType(type: string): Record<string, unknown>[] {
    return this.sent
      .filter((d): d is string => typeof d === 'string')
      .map((d) => JSON.parse(d) as Record<string, unknown>)
      .filter((m) => m.type === type);
  }
}

describe('scripted defense session (no Gemini)', () => {
  let socket: FakeSocket;
  let api: FakeInternalApi;

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    socket = new FakeSocket();
    api = new FakeInternalApi();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function handlerWith(provider: ScriptedVoiceProvider | FakeVoiceProvider) {
    return new VoiceConnectionHandler(
      socket,
      {
        engines: VoiceEngineSelector.single(provider),
        internalApi: api,
        encoder: new FakeEncoder(),
        store: new FakeStore(),
        logger: { log: () => undefined, warn: () => undefined },
      },
      { maxSessionSeconds: 900 },
    );
  }

  it('relays valid show_code calls, rejects the rest and reports the highlight timeline', async () => {
    api.response = redeemResponse({
      roundType: 'DEFENSE',
      promptRef: 'defense-interviewer@2',
      maxSeconds: 900,
      defense: CODE_DEFENSE,
    });
    const provider = new ScriptedVoiceProvider([
      ...script.say('Hola Ana, hablemos de tu código.', 100),
      ...script.call('c1', 'show_code', args(), 500),
      ...script.say('Mira estas líneas: ¿por qué validas aquí?'),
      ...script.answer('Valido el body antes de guardar.', 2_000),
      // Fuera del snapshot y fuera del ancla: nunca llegan al navegador.
      ...script.call('c2', 'show_code', args({ path: 'src/secret.ts' }), 500),
      ...script.call('c3', 'show_code', args({ startLine: 1, endLine: 30 }), 10),
      ...script.call(
        'c4',
        'show_code',
        args({ questionId: 'q4', path: 'src/tasks/store.ts', startLine: 2, endLine: 6 }),
        1_000,
      ),
      ...script.say('Gracias, hasta luego.', 1_000),
      ...script.call('c5', 'end_interview', undefined, 10),
    ]);
    const handler = handlerWith(provider);
    await handler.onMessage(
      Buffer.from(JSON.stringify({ type: 'start', ticket: VALID_TICKET })),
      false,
    );

    // Las dos funciones de la defensa: cierre y resaltado de código (con su JSON Schema).
    expect(provider.lastOptions?.tools?.map((t) => t.name)).toEqual(['end_interview', 'show_code']);
    expect(provider.lastOptions?.tools?.[1]?.parameters).toMatchObject({
      additionalProperties: false,
    });

    await vi.advanceTimersByTimeAsync(40_000);
    await handler.done;

    const relayed = socket.ofType('show_code');
    expect(relayed).toEqual([
      {
        type: 'show_code',
        questionId: 'q2',
        path: 'src/routes/tasks.ts',
        startLine: 12,
        endLine: 15,
        atMs: 600,
      },
      {
        type: 'show_code',
        questionId: 'q4',
        path: 'src/tasks/store.ts',
        startLine: 2,
        endLine: 6,
        atMs: 4_110,
      },
    ]);
    expect(provider.toolResponses).toEqual([
      { id: 'c1', name: 'show_code', response: { output: 'ok' } },
      { id: 'c2', name: 'show_code', response: { error: 'path_not_in_snapshot' } },
      { id: 'c3', name: 'show_code', response: { error: 'range_outside_anchor' } },
      { id: 'c4', name: 'show_code', response: { output: 'ok' } },
      {
        id: 'c5',
        name: 'end_interview',
        response: { output: 'ok', note: 'The interview is closed. Do not say anything else.' },
      },
    ]);

    expect(api.completed).toHaveLength(1);
    const report = api.completed[0]?.report;
    expect(voiceCompleteRequestSchema.safeParse(report).success).toBe(true);
    expect(report?.endReason).toBe('completed');
    expect(report?.highlights).toEqual([
      {
        kind: 'code',
        questionId: 'q2',
        path: 'src/routes/tasks.ts',
        startLine: 12,
        endLine: 15,
        atMs: 600,
      },
      {
        kind: 'code',
        questionId: 'q4',
        path: 'src/tasks/store.ts',
        startLine: 2,
        endLine: 6,
        atMs: 4_110,
      },
    ]);
    expect(report?.segments.some((s) => s.speaker === 'candidate')).toBe(true);
  });

  it('a range outside the anchor of a valid call is rejected and never relayed', async () => {
    api.response = redeemResponse({ roundType: 'DEFENSE', defense: CODE_DEFENSE });
    const provider = new ScriptedVoiceProvider([
      ...script.call('c1', 'show_code', args({ startLine: 18, endLine: 25 }), 100),
      ...script.call('c2', 'end_interview', undefined, 100),
    ]);
    const handler = handlerWith(provider);
    await handler.onMessage(
      Buffer.from(JSON.stringify({ type: 'start', ticket: VALID_TICKET })),
      false,
    );
    await vi.advanceTimersByTimeAsync(30_000);
    await handler.done;
    expect(socket.ofType('show_code')).toEqual([]);
    expect(provider.toolResponses[0]).toEqual({
      id: 'c1',
      name: 'show_code',
      response: { error: 'range_outside_anchor' },
    });
    expect(api.completed[0]?.report.highlights).toEqual([]);
  });

  it('show_evidence relays a section of the submission in evidence mode', async () => {
    api.response = redeemResponse({ roundType: 'DEFENSE', defense: EVIDENCE_DEFENSE });
    const provider = new ScriptedVoiceProvider([
      ...script.call('c1', 'show_evidence', { questionId: 'q1', ref: 'mvp' }, 100),
      ...script.call('c2', 'show_code', args(), 10),
      ...script.call('c3', 'end_interview', undefined, 100),
    ]);
    const handler = handlerWith(provider);
    await handler.onMessage(
      Buffer.from(JSON.stringify({ type: 'start', ticket: VALID_TICKET })),
      false,
    );
    expect(provider.lastOptions?.tools?.map((t) => t.name)).toEqual([
      'end_interview',
      'show_evidence',
    ]);
    await vi.advanceTimersByTimeAsync(30_000);
    await handler.done;
    expect(socket.ofType('show_evidence')).toEqual([
      { type: 'show_evidence', questionId: 'q1', ref: 'mvp', atMs: 100 },
    ]);
    expect(socket.ofType('show_code')).toEqual([]);
    expect(api.completed[0]?.report.highlights).toEqual([
      { kind: 'evidence', questionId: 'q1', ref: 'mvp', atMs: 100 },
    ]);
  });

  it('a behavioral session rejects show_code and reports no highlights', async () => {
    const provider = new FakeVoiceProvider();
    const handler = handlerWith(provider);
    await handler.onMessage(
      Buffer.from(JSON.stringify({ type: 'start', ticket: VALID_TICKET })),
      false,
    );
    provider.fire({ type: 'tool_call', id: 'x', name: 'show_code', args: args() });
    expect(socket.ofType('show_code')).toEqual([]);
    expect(provider.toolResponses).toEqual([
      { id: 'x', name: 'show_code', response: { error: 'unknown_function' } },
    ]);
    await handler.onMessage(Buffer.from(JSON.stringify({ type: 'finish' })), false);
    await handler.done;
    expect(api.completed[0]?.report.highlights).toBeUndefined();
  });
});
