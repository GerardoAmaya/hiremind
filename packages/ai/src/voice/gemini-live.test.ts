import { describe, expect, it } from 'vitest';
import { buildLiveConnectConfig, mapLiveMessage } from './gemini-live.js';

describe('mapLiveMessage', () => {
  it('returns no events for messages without server content', () => {
    expect(mapLiveMessage({})).toEqual([]);
  });

  it('decodes audio, transcripts and turn completion in order', () => {
    const pcm = Buffer.from([1, 2, 3, 4]);
    const events = mapLiveMessage({
      serverContent: {
        modelTurn: {
          parts: [
            { inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm.toString('base64') } },
          ],
        },
        inputTranscription: { text: 'hola' },
        outputTranscription: { text: 'buenos días' },
        turnComplete: true,
      },
    });
    expect(events).toEqual([
      { type: 'audio', pcm24k: pcm },
      { type: 'transcript', speaker: 'candidate', text: 'hola', finished: false },
      { type: 'transcript', speaker: 'interviewer', text: 'buenos días', finished: false },
      { type: 'turn_complete' },
    ]);
  });

  it('emits interrupted before anything else', () => {
    const events = mapLiveMessage({ serverContent: { interrupted: true } });
    expect(events).toEqual([{ type: 'interrupted' }]);
  });

  it('ignores non-audio inline data', () => {
    const events = mapLiveMessage({
      serverContent: {
        modelTurn: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AA==' } }] },
      },
    });
    expect(events).toEqual([]);
  });
});

describe('mapLiveMessage · F3', () => {
  it('maps tool calls (name, id and plain-object args; nameless calls are dropped)', () => {
    const events = mapLiveMessage({
      toolCall: {
        functionCalls: [
          { id: 'c1', name: 'end_interview' },
          { id: 'c2', name: 'show_code', args: { questionId: 'q1', startLine: 3 } },
          {},
        ],
      },
    });
    expect(events).toEqual([
      { type: 'tool_call', id: 'c1', name: 'end_interview' },
      { type: 'tool_call', id: 'c2', name: 'show_code', args: { questionId: 'q1', startLine: 3 } },
    ]);
  });

  it('propagates the finished flag of transcription chunks', () => {
    const events = mapLiveMessage({
      serverContent: { outputTranscription: { text: 'adiós', finished: true } },
    });
    expect(events).toEqual([
      { type: 'transcript', speaker: 'interviewer', text: 'adiós', finished: true },
    ]);
  });
});

describe('buildLiveConnectConfig', () => {
  const base = { language: 'es', systemInstruction: 'prompt' } as const;

  it('enables both transcriptions by default and declares no tools', () => {
    const config = buildLiveConnectConfig(base);
    expect(config.inputAudioTranscription).toEqual({});
    expect(config.outputAudioTranscription).toEqual({});
    expect(config.tools).toBeUndefined();
    expect(config.systemInstruction).toBe('prompt');
    expect(config.speechConfig?.languageCode).toBe('es-US');
    // Sin ajuste explícito: fin de habla con sensibilidad baja para no cortar pausas.
    expect(config.realtimeInputConfig).toEqual({
      automaticActivityDetection: { endOfSpeechSensitivity: 'END_SENSITIVITY_LOW' },
    });
  });

  it('disables provider VAD when the gateway detects turns', () => {
    const config = buildLiveConnectConfig(
      { ...base, turnDetection: 'manual' },
      { silenceDurationMs: 500 },
    );
    expect(config.realtimeInputConfig).toEqual({ automaticActivityDetection: { disabled: true } });
  });

  it('declares function tools without parameters, voice and VAD tuning', () => {
    const config = buildLiveConnectConfig(
      {
        ...base,
        language: 'en',
        voiceName: 'Kore',
        tools: [{ name: 'end_interview', description: 'Ends the interview' }],
        transcription: { input: false },
      },
      { silenceDurationMs: 500 },
    );
    expect(config.tools).toEqual([
      { functionDeclarations: [{ name: 'end_interview', description: 'Ends the interview' }] },
    ]);
    expect(config.inputAudioTranscription).toBeUndefined();
    expect(config.outputAudioTranscription).toEqual({});
    expect(config.speechConfig).toEqual({
      languageCode: 'en-US',
      voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
    });
    expect(config.realtimeInputConfig).toEqual({
      automaticActivityDetection: {
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
        silenceDurationMs: 500,
      },
    });
  });

  it('declares tool parameters as JSON Schema (F6 show_code)', () => {
    const parameters = { type: 'object', properties: { questionId: { type: 'string' } } };
    const config = buildLiveConnectConfig({
      ...base,
      tools: [{ name: 'show_code', description: 'Highlights code', parameters }],
    });
    expect(config.tools).toEqual([
      {
        functionDeclarations: [
          { name: 'show_code', description: 'Highlights code', parametersJsonSchema: parameters },
        ],
      },
    ]);
  });
});
