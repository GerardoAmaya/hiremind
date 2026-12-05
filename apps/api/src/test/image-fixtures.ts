import { deflateSync } from 'node:zlib';

/** Imágenes mínimas armadas byte a byte para probar la validación del logo (sin red ni binarios). */

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function pngChunk(type: string, data: Uint8Array = new Uint8Array()): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.byteLength, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** PNG RGB válido (decodificable) de un color, con chunks extra antes de IDAT y bytes al final. */
export function pngBytes(
  width: number,
  height: number,
  options: { extraChunks?: Buffer[]; trailing?: Uint8Array; rgb?: [number, number, number] } = {},
): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // profundidad
  ihdr[9] = 2; // RGB
  const [r, g, b] = options.rgb ?? [255, 178, 36];
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    ...(options.extraChunks ?? []),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND'),
    Buffer.from(options.trailing ?? []),
  ]);
}

function segment(marker: number, payload: Uint8Array): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(payload.byteLength + 2, 2);
  return Buffer.concat([head, payload]);
}

/** JPEG con la estructura de marcadores (no decodificable): suficiente para el parser. */
export function jpegBytes(
  width: number,
  height: number,
  options: { exif?: boolean; comment?: boolean; trailing?: Uint8Array } = {},
): Buffer {
  const sof = Buffer.alloc(15);
  sof[0] = 8;
  sof.writeUInt16BE(height, 1);
  sof.writeUInt16BE(width, 3);
  sof[5] = 3;
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(
      0xe0,
      Buffer.from('JFIF\u0000\u0001\u0001\u0000\u0000\u0001\u0000\u0001\u0000\u0000', 'latin1'),
    ),
    ...(options.exif
      ? [segment(0xe1, Buffer.from('Exif\u0000\u0000GPS 13.69N 89.21W secret', 'latin1'))]
      : []),
    ...(options.comment ? [segment(0xfe, Buffer.from('made by someone@example.com'))] : []),
    segment(0xdb, Buffer.alloc(65, 1)),
    segment(0xc0, sof),
    segment(0xc4, Buffer.alloc(20, 2)),
    segment(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
    Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56]),
    Buffer.from([0xff, 0xd9]),
    Buffer.from(options.trailing ?? []),
  ]);
}

function riffChunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, 'latin1');
  head.writeUInt32LE(data.byteLength, 4);
  return Buffer.concat([head, data, data.byteLength % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

/** WebP sin pérdida (VP8L) con o sin VP8X/EXIF/animación. Estructura válida para el parser. */
export function webpBytes(
  width: number,
  height: number,
  options: { exif?: boolean; animated?: boolean } = {},
): Buffer {
  const vp8l = Buffer.alloc(10);
  vp8l[0] = 0x2f;
  vp8l.writeUInt32LE(((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14), 1);
  const chunks: Buffer[] = [];
  if (options.exif === true || options.animated === true) {
    const vp8x = Buffer.alloc(10);
    vp8x[0] = (options.exif ? 0x08 : 0) | (options.animated ? 0x02 : 0);
    vp8x.writeUIntLE(width - 1, 4, 3);
    vp8x.writeUIntLE(height - 1, 7, 3);
    chunks.push(riffChunk('VP8X', vp8x));
  }
  chunks.push(riffChunk('VP8L', vp8l));
  if (options.exif) chunks.push(riffChunk('EXIF', Buffer.from('Exif GPS secret', 'latin1')));
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.byteLength + 4, 4);
  head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}
