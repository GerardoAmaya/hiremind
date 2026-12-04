import { describe, expect, it } from 'vitest';
import { parseEnv, voiceEnvSchema } from './env.js';
import { VOICE_SPEAK_MAX_CHARS } from './voice-engine-protocol.js';
import { clientControlMessageSchema, serverMessageSchema } from './voice-protocol.js';

describe('F7 voice engine protocol', () => {
  it('accepts engine and speak server messages', () => {
    expect(
      serverMessageSchema.parse({
        type: 'engine',
        name: 'cascade',
        tts: 'browser',
        clientTurns: true,
      }),
    ).toEqual({ type: 'engine', name: 'cascade', tts: 'browser', clientTurns: true });
    expect(serverMessageSchema.parse({ type: 'speak', text: 'Hola.' })).toEqual({
      type: 'speak',
      text: 'Hola.',
    });
    expect(
      serverMessageSchema.safeParse({
        type: 'engine',
        name: 'other',
        tts: 'browser',
        clientTurns: true,
      }).success,
    ).toBe(false);
    expect(serverMessageSchema.safeParse({ type: 'speak', text: '' }).success).toBe(false);
    expect(
      serverMessageSchema.safeParse({ type: 'speak', text: 'a'.repeat(VOICE_SPEAK_MAX_CHARS + 1) })
        .success,
    ).toBe(false);
  });

  it('accepts vad and playback client messages with a strict whitelist', () => {
    expect(clientControlMessageSchema.parse({ type: 'vad', event: 'start' })).toEqual({
      type: 'vad',
      event: 'start',
    });
    expect(clientControlMessageSchema.parse({ type: 'playback', event: 'end' })).toEqual({
      type: 'playback',
      event: 'end',
    });
    expect(clientControlMessageSchema.safeParse({ type: 'vad', event: 'maybe' }).success).toBe(
      false,
    );
    expect(
      clientControlMessageSchema.safeParse({ type: 'vad', event: 'end', text: 'injected' }).success,
    ).toBe(false);
  });
});

describe('voiceEnvSchema · F7 cascade', () => {
  const base = {
    CORS_ORIGINS: 'http://localhost:3000',
    GEMINI_API_KEY: 'g'.repeat(30),
    API_INTERNAL_URL: 'http://localhost:4000',
    INTERNAL_API_SECRET: 's'.repeat(40),
    S3_ENDPOINT: 'http://localhost:8333',
    S3_BUCKET: 'hiremind',
    S3_ACCESS_KEY_ID: 'a',
    S3_SECRET_ACCESS_KEY: 'b',
  };

  it('defaults: no Groq key (cascade off) and gemini,cascade order', () => {
    const env = parseEnv(voiceEnvSchema, { ...base, GROQ_API_KEY: '' });
    expect(env.GROQ_API_KEY).toBeUndefined();
    expect(env.VOICE_ENGINE_ORDER).toEqual(['gemini', 'cascade']);
    expect(env.GROQ_STT_MODEL).toBe('whisper-large-v3-turbo');
  });

  it('parses a custom order and rejects unknown or repeated engines', () => {
    expect(
      parseEnv(voiceEnvSchema, { ...base, VOICE_ENGINE_ORDER: 'cascade, gemini' })
        .VOICE_ENGINE_ORDER,
    ).toEqual(['cascade', 'gemini']);
    expect(() =>
      parseEnv(voiceEnvSchema, { ...base, VOICE_ENGINE_ORDER: 'gemini,openai' }),
    ).toThrow();
    expect(() =>
      parseEnv(voiceEnvSchema, { ...base, VOICE_ENGINE_ORDER: 'gemini,gemini' }),
    ).toThrow();
  });

  it('never echoes a short Groq key in the error', () => {
    try {
      parseEnv(voiceEnvSchema, { ...base, GROQ_API_KEY: 'gsk_short' });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toContain('GROQ_API_KEY');
      expect((error as Error).message).not.toContain('gsk_short');
    }
  });
});
