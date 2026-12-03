import { describe, expect, it } from 'vitest';
import { int16ToFloat32, rmsInt16 } from './pcm';

describe('pcm helpers', () => {
  it('computes RMS', () => {
    expect(rmsInt16(new Int16Array([]))).toBe(0);
    expect(rmsInt16(new Int16Array([16384, -16384]))).toBeCloseTo(0.5);
  });

  it('decodes little-endian int16 to float', () => {
    const buf = new ArrayBuffer(4);
    const view = new DataView(buf);
    view.setInt16(0, -32768, true);
    view.setInt16(2, 16384, true);
    expect(Array.from(int16ToFloat32(buf))).toEqual([-1, 0.5]);
  });
});
