import { describe, expect, it } from 'vitest';
import { LatencyMeter, percentile } from './latency.js';
import { pcmRms, SpeechDetector } from './speech-detector.js';
import { normalizeTranscript, TranscriptAggregator } from './transcript-aggregator.js';

// 40 ms a 16 kHz = 640 muestras.
const FRAME_SAMPLES = 640;
const voice = (amplitude = 8000) => {
  const buf = Buffer.alloc(FRAME_SAMPLES * 2);
  for (let i = 0; i < FRAME_SAMPLES; i++) {
    buf.writeInt16LE(i % 2 === 0 ? amplitude : -amplitude, i * 2);
  }
  return buf;
};
const silence = () => Buffer.alloc(FRAME_SAMPLES * 2);

describe('pcmRms', () => {
  it('is 0 for silence and ~amplitude for a square wave', () => {
    expect(pcmRms(silence())).toBe(0);
    expect(pcmRms(voice(16384))).toBeCloseTo(0.5, 3);
    expect(pcmRms(Buffer.alloc(0))).toBe(0);
  });
});

describe('SpeechDetector', () => {
  it('emits speech_start after the minimum speech and speech_end after the hangover', () => {
    const d = new SpeechDetector({ hangoverMs: 300, minSpeechMs: 120 });
    const events = [];
    let t = 0;
    for (let i = 0; i < 10; i++) events.push(...d.push(voice(), (t += 40)));
    expect(events).toEqual([{ type: 'speech_start', atMs: 0 }]);
    expect(d.speaking).toBe(true);
    const lastVoice = t;
    const after = [];
    for (let i = 0; i < 10; i++) after.push(...d.push(silence(), (t += 40)));
    expect(after).toEqual([{ type: 'speech_end', atMs: lastVoice }]);
    expect(d.speaking).toBe(false);
  });

  it('adapts the threshold to steady background noise', () => {
    const d = new SpeechDetector({ adaptive: true, threshold: 0.015, minSpeechMs: 120 });
    let t = 0;
    // Ruido constante algo por debajo del umbral base: sube el nivel de ruido sin contar como voz.
    const hum = voice(400);
    for (let i = 0; i < 200; i++) expect(d.push(hum, (t += 40))).toEqual([]);
    expect(d.currentThreshold).toBeGreaterThan(0.015 * 0.99);
    // La voz real sigue superando el umbral adaptado.
    const events = [];
    for (let i = 0; i < 5; i++) events.push(...d.push(voice(8000), (t += 40)));
    expect(events.map((e) => e.type)).toEqual(['speech_start']);
  });

  it('a pause shorter than the hangover does not end the speech', () => {
    const d = new SpeechDetector({ hangoverMs: 1300, minSpeechMs: 120 });
    let t = 0;
    const events = [];
    for (let i = 0; i < 10; i++) events.push(...d.push(voice(), (t += 40)));
    // Pausa de 800 ms para pensar: no cierra el turno.
    for (let i = 0; i < 20; i++) events.push(...d.push(silence(), (t += 40)));
    for (let i = 0; i < 10; i++) events.push(...d.push(voice(), (t += 40)));
    expect(events.map((e) => e.type)).toEqual(['speech_start']);
  });

  it('ignores short clicks below the minimum speech', () => {
    const d = new SpeechDetector({ hangoverMs: 200, minSpeechMs: 120 });
    const events = [...d.push(voice(), 40)];
    let t = 40;
    for (let i = 0; i < 10; i++) events.push(...d.push(silence(), (t += 40)));
    expect(events).toEqual([]);
  });

  it('ignores audio below the threshold', () => {
    const d = new SpeechDetector({ threshold: 0.05 });
    let t = 0;
    const events = [];
    for (let i = 0; i < 20; i++) events.push(...d.push(voice(100), (t += 40)));
    expect(events).toEqual([]);
  });

  it('flush returns the end of the last voiced frame while speaking', () => {
    const d = new SpeechDetector({ hangoverMs: 1000, minSpeechMs: 40 });
    d.push(voice(), 40);
    d.push(voice(), 80);
    d.push(silence(), 120);
    expect(d.flush()).toBe(80);
    expect(d.flush()).toBeUndefined();
  });
});

describe('latency', () => {
  it('computes nearest-rank percentiles', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([100], 95)).toBe(100);
    const sorted = Array.from({ length: 20 }, (_, i) => (i + 1) * 10);
    expect(percentile(sorted, 50)).toBe(100);
    expect(percentile(sorted, 95)).toBe(190);
  });

  it('summarizes samples and drops absurd values', () => {
    const meter = new LatencyMeter();
    expect(meter.summary()).toEqual({ p50Ms: null, p95Ms: null, samples: 0 });
    for (const v of [900, 700.4, 800, -5, 60_000, Number.NaN]) meter.record(v);
    expect(meter.summary()).toEqual({ p50Ms: 800, p95Ms: 900, samples: 3 });
  });
});

describe('TranscriptAggregator', () => {
  it('accumulates chunks into partials and closes with a final', () => {
    const agg = new TranscriptAggregator();
    expect(agg.append('interviewer', ' Hola,', 100)).toEqual({
      type: 'transcript',
      speaker: 'interviewer',
      text: 'Hola,',
      turnId: 0,
      final: false,
    });
    expect(agg.append('interviewer', ' ¿cómo  estás?', 300)?.text).toBe('Hola, ¿cómo estás?');
    expect(agg.close('interviewer', 900)).toEqual({
      type: 'transcript',
      speaker: 'interviewer',
      text: 'Hola, ¿cómo estás?',
      turnId: 0,
      final: true,
    });
    expect(agg.segments()).toEqual([
      { speaker: 'interviewer', text: 'Hola, ¿cómo estás?', startMs: 100, endMs: 900 },
    ]);
  });

  it('gives every new turn a higher turnId and keeps one open turn per speaker', () => {
    const agg = new TranscriptAggregator();
    agg.append('candidate', 'Trabajé en', 1000, 400);
    agg.append('interviewer', 'Interesante', 2000);
    // fragmento tardío del candidato mientras el entrevistador ya habla
    expect(agg.append('candidate', ' pagos.', 2100)?.turnId).toBe(0);
    expect(agg.close('candidate')?.text).toBe('Trabajé en pagos.');
    agg.close('interviewer', 3000);
    expect(agg.append('interviewer', 'Siguiente', 4000)?.turnId).toBe(2);
    expect(agg.segments().map((s) => [s.speaker, s.startMs, s.endMs])).toEqual([
      ['candidate', 400, 2100],
      ['interviewer', 2000, 3000],
    ]);
  });

  it('drops empty turns and whitespace-only chunks', () => {
    const agg = new TranscriptAggregator();
    expect(agg.append('candidate', '   ', 10)).toBeNull();
    expect(agg.close('candidate')).toBeNull();
    expect(agg.segments()).toEqual([]);
  });

  it('closeAll returns finals for every open turn', () => {
    const agg = new TranscriptAggregator();
    agg.append('candidate', 'a', 10);
    agg.append('interviewer', 'b', 20);
    expect(agg.closeAll().map((m) => m.final)).toEqual([true, true]);
    expect(agg.isOpen('candidate')).toBe(false);
  });

  it('normalizes whitespace', () => {
    expect(normalizeTranscript('  a \n b  ')).toBe('a b');
    // Marcas del proveedor cuando no hay habla: no son texto de nadie.
    expect(normalizeTranscript('<no speech>{pause}')).toBe('');
    expect(normalizeTranscript('Hola <noise> Camila {pause}')).toBe('Hola Camila');
  });
});
