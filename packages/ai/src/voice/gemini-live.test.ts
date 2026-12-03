import { describe, expect, it } from 'vitest';
import { mapLiveMessage } from './gemini-live.js';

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
      { type: 'transcript', speaker: 'candidate', text: 'hola' },
      { type: 'transcript', speaker: 'interviewer', text: 'buenos días' },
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
