import { LOGO_MAX_BYTES } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../common/api-error.js';
import { jpegBytes, pngBytes, pngChunk, webpBytes } from '../test/image-fixtures.js';
import { sanitizeLogo, sniffLogoType } from './logo-image.js';

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

function statusOf(fn: () => unknown): number | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.getStatus() : -1;
  }
}

describe('logo validation', () => {
  it('identifies PNG, JPEG and WebP by magic bytes only', () => {
    expect(sniffLogoType(pngBytes(40, 40))).toBe('image/png');
    expect(sniffLogoType(jpegBytes(40, 40))).toBe('image/jpeg');
    expect(sniffLogoType(webpBytes(40, 40))).toBe('image/webp');
    expect(sniffLogoType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(sniffLogoType(Buffer.from('GIF89a'))).toBeNull();
  });

  it('rejects SVG (even when declared as PNG) and any type mismatch with 415', () => {
    const svg = Buffer.from('<svg onload="alert(1)"></svg>');
    expect(statusOf(() => sanitizeLogo(svg, 'image/svg+xml'))).toBe(415);
    expect(statusOf(() => sanitizeLogo(svg, 'image/png'))).toBe(415);
    expect(statusOf(() => sanitizeLogo(pngBytes(40, 40), 'image/jpeg'))).toBe(415);
    expect(statusOf(() => sanitizeLogo(Buffer.from('GIF89a....'), 'image/gif'))).toBe(415);
  });

  it('rejects files over 1 MB with 413 before parsing', () => {
    const big = Buffer.concat([pngBytes(40, 40), Buffer.alloc(LOGO_MAX_BYTES)]);
    expect(statusOf(() => sanitizeLogo(big, 'image/png'))).toBe(413);
  });

  it('enforces the dimension range', () => {
    expect(statusOf(() => sanitizeLogo(pngBytes(16, 16), 'image/png'))).toBe(422);
    expect(statusOf(() => sanitizeLogo(jpegBytes(4096, 100), 'image/jpeg'))).toBe(422);
    expect(statusOf(() => sanitizeLogo(webpBytes(3000, 40), 'image/webp'))).toBe(422);
    expect(sanitizeLogo(pngBytes(64, 48), 'image/png')).toMatchObject({ width: 64, height: 48 });
  });

  it('strips PNG text metadata and anything after IEND', () => {
    const input = pngBytes(40, 40, {
      extraChunks: [pngChunk('tEXt', Buffer.from('Author\u0000someone@example.com', 'latin1'))],
      trailing: Buffer.from('PK\u0003\u0004<html><script>alert(1)</script>'),
    });
    const out = sanitizeLogo(input, 'image/png');
    expect(text(out.bytes)).not.toContain('someone@example.com');
    expect(text(out.bytes)).not.toContain('<script>');
    expect(text(out.bytes).endsWith('IEND®B`\u0082')).toBe(true);
  });

  it('rejects animated PNG and corrupt chunks', () => {
    const apng = pngBytes(40, 40, { extraChunks: [pngChunk('acTL', Buffer.alloc(8))] });
    expect(statusOf(() => sanitizeLogo(apng, 'image/png'))).toBe(422);
    const truncated = pngBytes(40, 40).subarray(0, 40);
    expect(statusOf(() => sanitizeLogo(truncated, 'image/png'))).toBe(422);
  });

  it('strips JPEG EXIF (GPS) and comments and trailing bytes', () => {
    const input = jpegBytes(120, 80, {
      exif: true,
      comment: true,
      trailing: Buffer.from('<?php echo 1; ?>'),
    });
    const out = sanitizeLogo(input, 'image/jpeg');
    expect(out).toMatchObject({ width: 120, height: 80, contentType: 'image/jpeg' });
    const body = text(out.bytes);
    expect(body).not.toContain('GPS');
    expect(body).not.toContain('someone@example.com');
    expect(body).not.toContain('<?php');
    expect(body).toContain('JFIF');
    expect(body.endsWith('ÿÙ')).toBe(true);
  });

  it('strips WebP EXIF, clears its flag and rejects animation', () => {
    const out = sanitizeLogo(webpBytes(200, 100, { exif: true }), 'image/webp');
    expect(out).toMatchObject({ width: 200, height: 100 });
    expect(text(out.bytes)).not.toContain('GPS');
    // Bandera EXIF (bit 3) apagada en VP8X y tamaño RIFF coherente.
    expect((out.bytes[20] ?? 0) & 0x08).toBe(0);
    expect(Buffer.from(out.bytes).readUInt32LE(4)).toBe(out.bytes.byteLength - 8);
    expect(statusOf(() => sanitizeLogo(webpBytes(40, 40, { animated: true }), 'image/webp'))).toBe(
      422,
    );
  });

  it('keeps a simple WebP intact', () => {
    const input = webpBytes(64, 64);
    expect(Buffer.from(sanitizeLogo(input, 'image/webp').bytes).equals(input)).toBe(true);
  });
});
