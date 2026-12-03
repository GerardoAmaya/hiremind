import type { ServerMessage } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { MAX_CAPTIONS, mergeCaption, type Caption } from './captions';
import { micErrorKind, browserSupportGaps } from './mic-check';
import { encodeControl, parseServerMessage } from './protocol';
import {
  initialRoomState,
  outcomeFromClose,
  outcomeView,
  recoveryDecision,
  roomReducer,
  type RoomEvent,
  type RoomState,
} from './room';

const server = (message: ServerMessage): RoomEvent => ({ type: 'server', message });
const run = (events: RoomEvent[], from: RoomState = initialRoomState) =>
  events.reduce(roomReducer, from);
const ready = server({ type: 'ready', sessionId: 's1', language: 'es', remainingSeconds: 1200 });

describe('protocol', () => {
  it('parses valid server messages with the shared schema', () => {
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'transcript',
          speaker: 'candidate',
          text: 'Hola',
          turnId: 3,
          final: false,
        }),
      ),
    ).toEqual({ type: 'transcript', speaker: 'candidate', text: 'Hola', turnId: 3, final: false });
    expect(parseServerMessage(JSON.stringify({ type: 'state', value: 'thinking' }))).toEqual({
      type: 'state',
      value: 'thinking',
    });
  });

  it('ignores non-JSON, unknown types and contract violations', () => {
    expect(parseServerMessage('not json')).toBeNull();
    expect(parseServerMessage(JSON.stringify({ type: 'hack' }))).toBeNull();
    expect(parseServerMessage(JSON.stringify({ type: 'state', value: 'dancing' }))).toBeNull();
    expect(parseServerMessage(JSON.stringify({ type: 'time', remainingSeconds: -1 }))).toBeNull();
  });

  it('encodes control messages through the strict whitelist', () => {
    const ticket = 't'.repeat(40);
    expect(JSON.parse(encodeControl({ type: 'start', ticket }))).toEqual({ type: 'start', ticket });
    expect(encodeControl({ type: 'finish' })).toBe('{"type":"finish"}');
    expect(() => encodeControl({ type: 'start', ticket: 'short' })).toThrow();
  });
});

describe('mergeCaption', () => {
  const partial = (
    text: string,
    turnId = 1,
    speaker: 'candidate' | 'interviewer' = 'candidate',
  ) => ({
    speaker,
    text,
    turnId,
    final: false,
  });

  it('accumulates fragment partials of the same turn', () => {
    let list: readonly Caption[] = [];
    list = mergeCaption(list, partial('Trabajé en'));
    list = mergeCaption(list, partial(' un equipo'));
    expect(list).toHaveLength(1);
    expect(list[0]?.text).toBe('Trabajé en un equipo');
    expect(list[0]?.final).toBe(false);
  });

  it('replaces cumulative partials instead of duplicating them', () => {
    let list: readonly Caption[] = [];
    list = mergeCaption(list, partial('Trabajé'));
    list = mergeCaption(list, partial('Trabajé en un equipo'));
    expect(list[0]?.text).toBe('Trabajé en un equipo');
  });

  it('lets the final replace the partial and ignores late partials', () => {
    let list: readonly Caption[] = [];
    list = mergeCaption(list, partial('trabaje en un ekipo'));
    list = mergeCaption(list, { ...partial('Trabajé en un equipo.'), final: true });
    list = mergeCaption(list, partial(' tarde'));
    expect(list).toEqual([
      { key: '0:candidate:1', speaker: 'candidate', text: 'Trabajé en un equipo.', final: true },
    ]);
  });

  it('keeps speakers and turns apart and keys them by session epoch', () => {
    let list: readonly Caption[] = [];
    list = mergeCaption(list, partial('Cuéntame', 1, 'interviewer'));
    list = mergeCaption(list, partial('Claro', 1, 'candidate'));
    list = mergeCaption(list, partial('Retomemos', 1, 'interviewer'), 1);
    expect(list.map((c) => c.key)).toEqual(['0:interviewer:1', '0:candidate:1', '1:interviewer:1']);
  });

  it('skips empty text and caps the list', () => {
    expect(mergeCaption([], partial('   '))).toEqual([]);
    let list: readonly Caption[] = [];
    for (let i = 0; i < MAX_CAPTIONS + 5; i++) list = mergeCaption(list, partial(`l${i}`, i));
    expect(list).toHaveLength(MAX_CAPTIONS);
    expect(list[0]?.text).toBe('l5');
  });
});

describe('roomReducer', () => {
  it('goes live on ready with the remaining time and counts down locally', () => {
    const state = run([{ type: 'connect' }, { type: 'socket_open' }, ready, { type: 'tick' }]);
    expect(state.phase).toBe('live');
    expect(state.connected).toBe(true);
    expect(state.interviewer).toBe('listening');
    expect(state.remainingSeconds).toBe(1199);
    expect(run([server({ type: 'time', remainingSeconds: 45 })], state).remainingSeconds).toBe(45);
  });

  it('does not tick before ready nor below zero', () => {
    expect(run([{ type: 'connect' }, { type: 'tick' }]).remainingSeconds).toBeNull();
    const low = run([ready, server({ type: 'time', remainingSeconds: 0 }), { type: 'tick' }]);
    expect(low.remainingSeconds).toBe(0);
  });

  it('follows interviewer state messages and falls back to listening on interruption', () => {
    let state = run([ready, server({ type: 'state', value: 'thinking' })]);
    expect(state.interviewer).toBe('thinking');
    state = run(
      [server({ type: 'state', value: 'speaking' }), server({ type: 'interrupted' })],
      state,
    );
    expect(state.interviewer).toBe('listening');
  });

  it('merges captions using the current epoch', () => {
    const state = run([
      { type: 'connect' },
      ready,
      server({ type: 'transcript', speaker: 'interviewer', text: 'Hola', turnId: 0, final: true }),
    ]);
    expect(state.captions[0]?.key).toBe('1:interviewer:0');
  });

  it.each([
    ['completed', 'thanks'],
    ['candidate_finished', 'thanks'],
    ['time_limit', 'thanks'],
    ['disconnected', 'recover'],
    ['provider_error', 'recover'],
    ['error', 'recover'],
    ['whatever', 'recover'],
  ])('maps closed %s to the %s screen', (reason, view) => {
    const state = run([ready, server({ type: 'closed', reason })]);
    expect(state.phase).toBe('ended');
    expect(state.outcome && outcomeView(state.outcome)).toBe(view);
  });

  it('treats an unexpected socket close as a drop', () => {
    const state = run([ready, { type: 'socket_closed' }]);
    expect(state.outcome).toEqual({ kind: 'dropped', reason: 'disconnected' });
  });

  it('keeps the first outcome but lets a round-closing confirmation win', () => {
    const closed = run([
      ready,
      server({ type: 'closed', reason: 'candidate_finished' }),
      { type: 'socket_closed' },
    ]);
    expect(closed.outcome).toEqual({ kind: 'finished', reason: 'candidate_finished' });
    const recovered = run([
      ready,
      server({ type: 'error', code: 'provider_unavailable', message: 'x' }),
      server({ type: 'closed', reason: 'completed' }),
    ]);
    expect(recovered.outcome).toEqual({ kind: 'finished', reason: 'completed' });
  });

  it('maps quota errors to the quota screen and ignores bad_message while live', () => {
    const quota = run([server({ type: 'error', code: 'quota_exceeded', message: 'x' })]);
    expect(quota.outcome && outcomeView(quota.outcome)).toBe('quota');
    const live = run([ready, server({ type: 'error', code: 'bad_message', message: 'x' })]);
    expect(live.phase).toBe('live');
    const auth = run([server({ type: 'error', code: 'unauthorized', message: 'x' })]);
    expect(auth.outcome).toEqual({ kind: 'dropped', reason: 'unauthorized' });
  });

  it('marks finishing only while live and reports mic failures', () => {
    expect(run([{ type: 'finish_requested' }]).finishing).toBe(false);
    expect(run([ready, { type: 'finish_requested' }]).finishing).toBe(true);
    const mic = run([ready, { type: 'mic_failed', error: 'denied' }]);
    expect(mic.outcome && outcomeView(mic.outcome)).toBe('mic');
  });

  it('starts a clean attempt on reconnect, keeping earlier captions', () => {
    const dropped = run([
      { type: 'connect' },
      ready,
      server({ type: 'transcript', speaker: 'candidate', text: 'Hola', turnId: 0, final: true }),
      { type: 'socket_closed' },
    ]);
    const again = run([{ type: 'connect' }], dropped);
    expect(again.phase).toBe('connecting');
    expect(again.outcome).toBeNull();
    expect(again.epoch).toBe(2);
    expect(again.captions).toHaveLength(1);
  });

  it('exposes the close reason mapping directly', () => {
    expect(outcomeFromClose('time_limit')).toEqual({ kind: 'finished', reason: 'time_limit' });
    expect(outcomeFromClose('provider_error')).toEqual({
      kind: 'dropped',
      reason: 'provider_error',
    });
  });
});

describe('recoveryDecision', () => {
  it('offers reconnect while the round is open and reconnects remain', () => {
    expect(recoveryDecision({ status: 'IN_PROGRESS', reconnectsLeft: 1 })).toBe('reconnect');
    expect(recoveryDecision({ status: 'PENDING', reconnectsLeft: 2 })).toBe('reconnect');
    expect(recoveryDecision(null)).toBe('reconnect');
  });

  it('asks to contact the company when no reconnects are left', () => {
    expect(recoveryDecision({ status: 'IN_PROGRESS', reconnectsLeft: 0 })).toBe('contact');
  });

  it('shows the thanks screen if the API already closed the round', () => {
    for (const status of ['COMPLETED', 'EVALUATING', 'EVALUATED', 'FAILED'] as const) {
      expect(recoveryDecision({ status, reconnectsLeft: 0 })).toBe('finished');
    }
  });
});

describe('microphone checks', () => {
  it.each([
    ['NotAllowedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'no_device'],
    ['OverconstrainedError', 'no_device'],
    ['NotReadableError', 'in_use'],
    ['AbortError', 'in_use'],
    ['TypeError', 'unsupported'],
    ['Weird', 'unknown'],
  ])('maps %s to %s', (name, kind) => {
    expect(micErrorKind({ name })).toBe(kind);
  });

  it('handles non-error values', () => {
    expect(micErrorKind(null)).toBe('unknown');
    expect(micErrorKind('boom')).toBe('unknown');
  });

  it('lists what the browser is missing', () => {
    const fn = () => undefined;
    expect(
      browserSupportGaps({
        isSecureContext: true,
        navigator: { mediaDevices: { getUserMedia: fn } },
        AudioWorkletNode: fn,
        WebSocket: fn,
      }),
    ).toEqual([]);
    expect(browserSupportGaps({ isSecureContext: false, navigator: {} })).toEqual([
      'secure_context',
      'media_devices',
      'audio_worklet',
      'websocket',
    ]);
  });
});
