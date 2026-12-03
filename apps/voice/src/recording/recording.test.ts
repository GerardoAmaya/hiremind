import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { FfmpegOpusEncoder } from './audio-encoder.js';
import { pcmToSamples, RecordingTimeline, resampleLinear } from './timeline.js';

const pcm = (values: number[]) => {
  const buf = Buffer.alloc(values.length * 2);
  values.forEach((v, i) => buf.writeInt16LE(v, i * 2));
  return buf;
};
const constant = (samples: number, value: number) => pcm(Array(samples).fill(value) as number[]);

describe('resampleLinear', () => {
  it('upsamples 16k -> 24k with linear interpolation', () => {
    const out = resampleLinear(Int16Array.from([0, 300, 600, 900]), 16_000, 24_000);
    expect(out.length).toBe(6);
    expect(Array.from(out)).toEqual([0, 200, 400, 600, 800, 900]);
  });

  it('returns a copy when rates match', () => {
    const input = Int16Array.from([1, 2]);
    const out = resampleLinear(input, 24_000, 24_000);
    expect(Array.from(out)).toEqual([1, 2]);
    expect(out).not.toBe(input);
  });

  it('pcmToSamples reads little-endian int16', () => {
    expect(Array.from(pcmToSamples(pcm([-2, 32767])))).toEqual([-2, 32767]);
  });
});

describe('RecordingTimeline', () => {
  it('is empty until audio arrives', () => {
    const tl = new RecordingTimeline(10_000);
    expect(tl.empty).toBe(true);
    expect([...tl.interleaved()]).toEqual([]);
  });

  it('places candidate audio (left) so it ends at "now", resampled to 24 kHz', () => {
    const tl = new RecordingTimeline(10_000);
    // 100 ms a 16 kHz = 1600 muestras -> 2400 a 24 kHz, recibidas a los 1000 ms
    tl.addCandidate(constant(1600, 1000), 1000);
    expect(tl.sampleAt('left', 24_000 - 2401)).toBe(0);
    expect(tl.sampleAt('left', 24_000 - 2400)).toBe(1000);
    expect(tl.sampleAt('left', 23_999)).toBe(1000);
    expect(tl.sampleAt('right', 23_000)).toBe(0);
    expect(tl.durationMs).toBe(1000);
  });

  it('chains bursty candidate frames instead of overlapping them', () => {
    const tl = new RecordingTimeline(10_000);
    tl.addCandidate(constant(1600, 1), 100);
    tl.addCandidate(constant(1600, 2), 100);
    expect(tl.sampleAt('left', 0)).toBe(1);
    expect(tl.sampleAt('left', 2400)).toBe(2);
    expect(tl.totalSamples).toBe(4800);
  });

  it('schedules interviewer audio (right) at max(now, end of previous chunk)', () => {
    const tl = new RecordingTimeline(10_000);
    // 200 ms de audio cada chunk (4800 muestras), dos llegan juntos a los 500 ms
    expect(tl.addInterviewer(constant(4800, 7), 500)).toBe(700);
    expect(tl.addInterviewer(constant(4800, 8), 500)).toBe(900);
    expect(tl.sampleAt('right', 12_000 - 1)).toBe(0);
    expect(tl.sampleAt('right', 12_000)).toBe(7);
    expect(tl.sampleAt('right', 16_800)).toBe(8);
    // un chunk que llega después del final queda en "ahora"
    tl.addInterviewer(constant(240, 9), 2000);
    expect(tl.sampleAt('right', 48_000)).toBe(9);
  });

  it('drops interviewer audio scheduled after an interruption', () => {
    const tl = new RecordingTimeline(10_000);
    tl.addInterviewer(constant(24_000, 5), 0); // 0..1000 ms
    tl.interrupt(400);
    expect(tl.sampleAt('right', 9599)).toBe(5);
    expect(tl.sampleAt('right', 9600)).toBe(0);
    expect(tl.interviewerEndMs(400)).toBe(400);
    // lo siguiente se programa desde "ahora", no desde el final viejo
    tl.addInterviewer(constant(240, 6), 500);
    expect(tl.sampleAt('right', 12_000)).toBe(6);
  });

  it('bounds memory to the configured duration', () => {
    const tl = new RecordingTimeline(1000);
    tl.addInterviewer(constant(48_000, 1), 0); // 2 s
    expect(tl.totalSamples).toBe(24_000);
  });

  it('interleaves left/right as s16le stereo', () => {
    const tl = new RecordingTimeline(1000);
    tl.addInterviewer(pcm([11, 12]), 0);
    const [chunk] = [...tl.interleaved()];
    expect(chunk?.length).toBe(8);
    expect(chunk?.readInt16LE(0)).toBe(0);
    expect(chunk?.readInt16LE(2)).toBe(11);
    expect(chunk?.readInt16LE(6)).toBe(12);
  });
});

function hasFfmpeg(): boolean {
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!hasFfmpeg())('FfmpegOpusEncoder (integration)', () => {
  it('encodes a short stereo tone to Ogg Opus', async () => {
    const tl = new RecordingTimeline(5_000);
    const tone = Buffer.alloc(24_000 * 2);
    for (let i = 0; i < 24_000; i++) {
      tone.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / 24_000)), i * 2);
    }
    tl.addInterviewer(tone, 0);
    const out = await new FfmpegOpusEncoder().encode(tl.interleaved(), {
      sampleRate: 24_000,
      channels: 2,
    });
    expect(out.subarray(0, 4).toString('ascii')).toBe('OggS');
    expect(out.length).toBeGreaterThan(500);
    expect(out.toString('latin1')).toContain('OpusHead');
  }, 30_000);

  it('fails cleanly when the binary does not exist', async () => {
    const encoder = new FfmpegOpusEncoder({ binary: '/nonexistent/ffmpeg' });
    await expect(
      encoder.encode([Buffer.alloc(4)], { sampleRate: 24_000, channels: 2 }),
    ).rejects.toThrow();
  });
});
