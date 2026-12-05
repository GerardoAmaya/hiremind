import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { GooglePhotoError, GooglePhotoFetcher, safeGooglePictureUrl } from './google-photo.js';
import { createSlotLimiter, processProfilePhoto } from './profile-photo.js';

describe('createSlotLimiter', () => {
  it('never runs more than the cap, even when a caller arrives as a slot is released', async () => {
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    // El que llega lo hace a distintos microtasks de la liberación: con un semáforo que baja el
    // contador antes de despertar al siguiente, alguno de ellos se cuela y corren tres.
    for (let ticks = 0; ticks < 8; ticks += 1) {
      const limit = createSlotLimiter(2);
      let active = 0;
      let peak = 0;
      const task = async (wait: Promise<void>) => {
        active += 1;
        peak = Math.max(peak, active);
        await wait;
        active -= 1;
      };
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const running = [
        limit(() => task(gate)),
        limit(() => task(sleep(20))),
        limit(() => task(sleep(20))),
      ];
      let chain = gate;
      for (let i = 0; i < ticks; i += 1) chain = chain.then(() => undefined);
      running.push(chain.then(() => limit(() => task(sleep(5)))));
      release();
      await Promise.all(running);
      expect(peak, `arriving ${String(ticks)} microtasks after the release`).toBe(2);
    }
  });
});

describe('processProfilePhoto', () => {
  it('keeps only the first frame of an animated WebP', async () => {
    // Tres cuadros (rojo, verde, azul): solo debe quedar el primero.
    const frames = await Promise.all(
      ['#ff0000', '#00ff00', '#0000ff'].map((background) =>
        sharp({ create: { width: 128, height: 128, channels: 3, background } })
          .png()
          .toBuffer(),
      ),
    );
    const animated = await sharp(frames, { join: { animated: true } })
      .webp({ loop: 0 })
      .toBuffer();
    expect((await sharp(animated).metadata()).pages).toBe(3);
    const out = Buffer.from(await processProfilePhoto(animated, 'image/webp'));
    const meta = await sharp(out, { animated: true }).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 256, height: 256 });
    expect(meta.pages ?? 1).toBe(1);
    const { dominant } = await sharp(out).stats();
    expect(dominant.r).toBeGreaterThan(200);
    expect(dominant.g).toBeLessThan(60);
  });

  it('applies the EXIF orientation before cropping and drops the tag', async () => {
    // 400 x 200 con Orientation=6 (girar 90°): la foto "real" es vertical.
    const rotated = await sharp({
      create: { width: 400, height: 200, channels: 3, background: '#a52' },
    })
      .jpeg()
      .withExif({ IFD0: { Orientation: '6' } })
      .toBuffer();
    const out = Buffer.from(await processProfilePhoto(rotated, 'image/jpeg'));
    const meta = await sharp(out).metadata();
    expect(meta.orientation).toBeUndefined();
    expect(meta.exif).toBeUndefined();
  });
});

describe('safeGooglePictureUrl', () => {
  it('accepts only https on the exact allowlisted host and asks for 512 px', () => {
    expect(safeGooglePictureUrl('https://lh3.googleusercontent.com/a/abc=s96-c')).toBe(
      'https://lh3.googleusercontent.com/a/abc=s512-c',
    );
    expect(safeGooglePictureUrl('https://lh3.googleusercontent.com/a/abc#frag')).toBe(
      'https://lh3.googleusercontent.com/a/abc',
    );
    for (const bad of [
      undefined,
      42,
      '',
      'not a url',
      'http://lh3.googleusercontent.com/a/abc',
      'https://LH3.googleusercontent.com.attacker.test/a',
      'https://googleusercontent.com/a',
      'https://lh5.googleusercontent.com/a',
      'https://lh3.googleusercontent.com@evil.test/a',
      'https://x:y@lh3.googleusercontent.com/a',
      'https://lh3.googleusercontent.com:444/a',
      'file:///etc/passwd',
      `https://lh3.googleusercontent.com/${'x'.repeat(2048)}`,
    ]) {
      expect(safeGooglePictureUrl(bad)).toBeNull();
    }
  });
});

describe('GooglePhotoFetcher', () => {
  it('re-checks the stored URL and never calls fetch for a host outside the allowlist', async () => {
    let calls = 0;
    const fetcher = new GooglePhotoFetcher(() => {
      calls += 1;
      return Promise.resolve(new Response(null, { status: 200 }));
    });
    await expect(fetcher.fetch('https://169.254.169.254/latest/meta-data')).rejects.toBeInstanceOf(
      GooglePhotoError,
    );
    expect(calls).toBe(0);
  });
});
