/** Energía RMS de un bloque PCM 16-bit, normalizada a [0, 1]. */
export function rmsInt16(samples: Int16Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const s of samples) {
    const v = s / 0x8000;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

/** PCM 16-bit little-endian -> Float32 [-1, 1] para reproducir con Web Audio. */
export function int16ToFloat32(buffer: ArrayBuffer): Float32Array<ArrayBuffer> {
  const view = new DataView(buffer);
  const out = new Float32Array(buffer.byteLength >> 1);
  for (let i = 0; i < out.length; i++) {
    out[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return out;
}
