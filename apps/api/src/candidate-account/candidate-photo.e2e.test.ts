import {
  CANDIDATE_ACCOUNT_CONSENT_VERSION,
  CANDIDATE_PHOTO_MAX_BYTES,
  CAREERS_CONSENT_VERSION,
  candidateAccountProfileSchema,
  candidateDataExportSchema,
  candidatePhotoUrlSchema,
  candidateSessionSchema,
  type CandidateAccountProfile,
  type CareersSettings,
  type Job,
} from '@hiremind/shared';
import sharp, { type Exif } from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TurnstileVerifier } from '../demo/turnstile.js';
import type { MemoryStorageService } from '../storage/storage.service.js';
import { tinyPdf } from '../test/fake-ai.js';
import { FakeGoogleOidcClient, googleSubject } from '../test/fake-google.js';
import { createJob, cvForm } from '../test/hiring-fixtures.js';
import { pngChunk } from '../test/image-fixtures.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  type TestApp,
  uniqueEmail,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import type { FetchLike } from './google-photo.js';

class FakeTurnstile extends TurnstileVerifier {
  override verify(_secret: string, token: string): Promise<boolean> {
    return Promise.resolve(token === 'valid-token');
  }
}

/** fetch falso de "Usar mi foto de Google": registra cada llamada y responde lo que diga el test. */
class FakePhotoFetch {
  readonly calls: { url: string; init: RequestInit }[] = [];
  respond: (url: string) => Response = () => new Response(null, { status: 500 });
  readonly fn: FetchLike = (url, init) => {
    this.calls.push({ url, init });
    return Promise.resolve(this.respond(url));
  };
}

const ENV = {
  TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
  GOOGLE_CLIENT_ID: '1234567890-test.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'test-google-secret',
};

const GOOGLE_PICTURE = 'https://lh3.googleusercontent.com/a/ACg8ocJ-test-photo=s96-c';
const GOOGLE_PICTURE_512 = 'https://lh3.googleusercontent.com/a/ACg8ocJ-test-photo=s512-c';

async function sql<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query(query, params)).rows as T[]);
}

function magicToken(text: string | undefined): string {
  const match = /\/candidate\/verify#([A-Za-z0-9_-]+)/.exec(text ?? '');
  if (match?.[1] === undefined) throw new Error('No magic link');
  return match[1];
}

/** Imagen real generada con sharp (sin binarios en el repo). */
function image(
  format: 'jpeg' | 'png' | 'webp',
  width = 640,
  height = 480,
  exif?: Exif,
): Promise<Buffer> {
  const base = sharp({
    create: { width, height, channels: 3, background: { r: 40, g: 170, b: 200 } },
  })[format]();
  return (exif === undefined ? base : base.withExif(exif)).toBuffer();
}

/** PNG con solo la cabecera (IHDR) de las dimensiones pedidas y datos mínimos: no se decodifica. */
function pngHeaderOnly(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])),
    pngChunk('IEND'),
  ]);
}

function photoForm(bytes: Uint8Array, type: string, name = 'me.jpg'): FormData {
  const form = new FormData();
  form.append('photo', new Blob([Buffer.from(bytes)], { type }), name);
  return form;
}

describe('candidate profile photo (e2e)', () => {
  let t: TestApp;
  let google: FakeGoogleOidcClient;
  let photoFetch: FakePhotoFetch;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;
  let slug: string;
  let job: Job;
  const storage = () => t.storage as MemoryStorageService;

  async function signIn(
    email = uniqueEmail('cand'),
  ): Promise<{ client: HttpClient; email: string }> {
    const client = new HttpClient(t.baseUrl);
    const res = await client.post('/v1/candidate-auth/magic-link', {
      email,
      locale: 'es',
      consent: true,
      consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION,
    });
    expect(res.status).toBe(202);
    const verified = await client.post('/v1/candidate-auth/magic-link/verify', {
      token: magicToken(t.email.lastTo(email)?.text),
    });
    expect(verified.status).toBe(200);
    return { client, email };
  }

  /**
   * Entra con Google con el `picture` dado. Sin `identity` crea una cuenta nueva (con el aviso);
   * con el mismo `sub` vuelve a entrar en la cuenta vinculada; con el correo de una cuenta de link
   * mágico la vincula.
   */
  async function signInWithGoogle(
    picture?: string,
    identity: { sub?: string; email?: string } = {},
  ): Promise<{ client: HttpClient; email: string; sub: string }> {
    const client = new HttpClient(t.baseUrl);
    const start = await client.get(
      `/v1/candidate-auth/google/start?consent=${CANDIDATE_ACCOUNT_CONSENT_VERSION}`,
    );
    expect(start.status).toBe(302);
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const email = identity.email ?? uniqueEmail('g-cand');
    const sub = identity.sub ?? googleSubject();
    const code = google.issueCode({
      sub,
      email,
      name: 'Grace Hopper',
      ...(picture === undefined ? {} : { picture }),
    });
    const callback = await client.get(
      `/v1/candidate-auth/google/callback?${new URLSearchParams({ state, code }).toString()}`,
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('/candidate/profile');
    return { client, email, sub };
  }

  async function googlePictureOf(email: string): Promise<string | null> {
    const [row] = await sql<{ googlePictureUrl: string | null }>(
      'SELECT "googlePictureUrl" FROM "CandidateAccount" WHERE email = $1',
      [email],
    );
    return row?.googlePictureUrl ?? null;
  }

  async function profileOf(client: HttpClient): Promise<CandidateAccountProfile> {
    const res = await client.get('/v1/candidate-account/profile');
    expect(res.status).toBe(200);
    return candidateAccountProfileSchema.parse(await res.json());
  }

  async function upload(client: HttpClient, bytes: Uint8Array, type: string) {
    return client.upload('/v1/candidate-account/photo', photoForm(bytes, type));
  }

  async function photoKey(email: string): Promise<string | null> {
    const [row] = await sql<{ photoKey: string | null }>(
      'SELECT "photoKey" FROM "CandidateAccount" WHERE email = $1',
      [email],
    );
    return row?.photoKey ?? null;
  }

  beforeAll(async () => {
    google = new FakeGoogleOidcClient();
    photoFetch = new FakePhotoFetch();
    t = await createTestApp({
      env: ENV,
      turnstile: new FakeTurnstile(),
      googleOidc: google,
      googlePhotoFetch: photoFetch.fn,
    });
    owner = await registerOrg(t.baseUrl, 'Pixel Org');
    orgId = owner.session.organization.id;
    slug = ((await (await owner.client.get(`/v1/orgs/${orgId}/careers`)).json()) as CareersSettings)
      .slug;
    job = await createJob(owner.client, orgId, { title: 'Pixel Backend' });
    expect(
      (await owner.client.post(`/v1/orgs/${orgId}/jobs/${job.id}/publish`, { published: true }))
        .status,
    ).toBe(200);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(() => {
    photoFetch.calls.length = 0;
    photoFetch.respond = () => new Response(null, { status: 500 });
  });

  describe('upload', () => {
    it('crops to a 256 px WebP square and strips EXIF (GPS) and every other metadata', async () => {
      const { client, email } = await signIn();
      const jpeg = await image('jpeg', 800, 500, {
        IFD0: { Copyright: 'secret-owner@example.test', Artist: 'Someone Private' },
        IFD3: {
          GPSLatitudeRef: 'N',
          GPSLatitude: '13/1 41/1 0/1',
          GPSLongitudeRef: 'W',
          GPSLongitude: '89/1 12/1 0/1',
        },
      });
      // El archivo de prueba sí lleva EXIF con GPS.
      const inputMeta = await sharp(jpeg).metadata();
      expect(inputMeta.exif).toBeDefined();
      expect(jpeg.includes('secret-owner')).toBe(true);

      const res = await upload(client, jpeg, 'image/jpeg');
      expect(res.status).toBe(200);
      const profile = candidateAccountProfileSchema.parse(await res.json());
      expect(profile.photo).not.toBeNull();
      expect(profile.googlePhotoAvailable).toBe(false);

      const key = await photoKey(email);
      expect(key).toMatch(
        new RegExp(`^candidate-accounts/${profile.id}/photo-[0-9a-f-]{36}\\.webp$`),
      );
      const stored = storage().objects.get(key ?? '');
      expect(stored?.contentType).toBe('image/webp');
      expect(stored?.cacheControl).toBe('private, max-age=86400, immutable');
      const body = Buffer.from(stored?.body ?? []);
      const meta = await sharp(body).metadata();
      expect(meta).toMatchObject({ format: 'webp', width: 256, height: 256 });
      expect(meta.exif).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.icc).toBeUndefined();
      expect(body.includes('Exif')).toBe(false);
      expect(body.includes('secret-owner')).toBe(false);
      expect(body.includes('Someone Private')).toBe(false);
      // La URL firmada sale con la llave, nunca la llave sola en otro campo.
      expect(profile.photo?.url).toContain(encodeURIComponent(key ?? ''));

      // La sesión (menú y cabecera) trae la URL firmada para la propia persona.
      const me = candidateSessionSchema.parse(
        await (await client.get('/v1/candidate-auth/me')).json(),
      );
      expect(me.account.photoUrl).toContain(encodeURIComponent(key ?? ''));
      const url = candidatePhotoUrlSchema.parse(
        await (await client.get('/v1/candidate-account/photo/url')).json(),
      );
      expect(url.url).toContain(encodeURIComponent(key ?? ''));
    });

    it('accepts PNG and WebP uploads (the first-frame rule is covered by the unit test)', async () => {
      const { client } = await signIn();
      expect((await upload(client, await image('png', 300, 900), 'image/png')).status).toBe(200);
      expect((await upload(client, await image('webp', 900, 300), 'image/webp')).status).toBe(200);
    });

    it('rejects other types, mismatched declarations and files without the image signature', async () => {
      const { client, email } = await signIn();
      const gif = await sharp({
        create: { width: 100, height: 100, channels: 3, background: '#000' },
      })
        .gif()
        .toBuffer();
      expect((await upload(client, gif, 'image/gif')).status).toBe(415);
      // Un GIF declarado como PNG: los magic bytes mandan.
      expect((await upload(client, gif, 'image/png')).status).toBe(415);
      expect((await upload(client, tinyPdf('nope'), 'image/jpeg')).status).toBe(415);
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>');
      expect((await upload(client, svg, 'image/svg+xml')).status).toBe(415);
      // PNG real declarado como JPEG.
      expect((await upload(client, await image('png'), 'image/jpeg')).status).toBe(415);
      // Sin archivo o con otro campo.
      expect((await client.upload('/v1/candidate-account/photo', new FormData())).status).toBe(400);
      const wrongField = new FormData();
      wrongField.append(
        'cv',
        new Blob([Buffer.from(await image('png'))], { type: 'image/png' }),
        'x.png',
      );
      expect((await client.upload('/v1/candidate-account/photo', wrongField)).status).toBe(400);
      expect(await photoKey(email)).toBeNull();
    });

    it('rejects decompression bombs, oversize files and too small images before decoding', async () => {
      const { client, email } = await signIn();
      // Cabecera de 30000 x 30000 (900 MP) con unos pocos bytes: se rechaza sin decodificar.
      expect((await upload(client, pngHeaderOnly(30_000, 30_000), 'image/png')).status).toBe(422);
      // Lados dentro del tope pero 49 MP (sobre el máximo de píxeles).
      expect((await upload(client, pngHeaderOnly(7_000, 7_000), 'image/png')).status).toBe(422);
      expect((await upload(client, await image('png', 32, 32), 'image/png')).status).toBe(422);
      // Más de 5 MB: multer corta con 413.
      const big = Buffer.alloc(CANDIDATE_PHOTO_MAX_BYTES + 1, 0);
      big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
      expect((await upload(client, big, 'image/png')).status).toBe(413);
      // Corrupta (firma JPEG sin imagen).
      expect(
        (await upload(client, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 1, 2]), 'image/jpeg'))
          .status,
      ).toBe(422);
      expect(await photoKey(email)).toBeNull();
    });

    it('replacing deletes the previous object; removing deletes it and clears the profile', async () => {
      const { client, email } = await signIn();
      expect((await upload(client, await image('jpeg'), 'image/jpeg')).status).toBe(200);
      const first = await photoKey(email);
      expect(storage().objects.has(first ?? '')).toBe(true);

      expect((await upload(client, await image('png'), 'image/png')).status).toBe(200);
      const second = await photoKey(email);
      expect(second).not.toBe(first);
      expect(storage().objects.has(first ?? '')).toBe(false);
      expect(storage().objects.has(second ?? '')).toBe(true);

      const removed = await client.delete('/v1/candidate-account/photo');
      expect(removed.status).toBe(200);
      expect(candidateAccountProfileSchema.parse(await removed.json()).photo).toBeNull();
      expect(storage().objects.has(second ?? '')).toBe(false);
      expect(await photoKey(email)).toBeNull();
      expect((await client.delete('/v1/candidate-account/photo')).status).toBe(404);
      expect((await client.get('/v1/candidate-account/photo/url')).status).toBe(404);
      const me = candidateSessionSchema.parse(
        await (await client.get('/v1/candidate-auth/me')).json(),
      );
      expect(me.account.photoUrl).toBeNull();
    });
  });

  describe('authorization (anti-BOLA)', () => {
    it('only the owner session reaches its photo; another account and other realms do not', async () => {
      const a = await signIn();
      const b = await signIn();
      expect((await upload(a.client, await image('jpeg'), 'image/jpeg')).status).toBe(200);
      const keyA = await photoKey(a.email);

      // B no ve ni puede quitar la foto de A (las rutas no reciben ids: la cuenta sale del JWT).
      expect((await b.client.get('/v1/candidate-account/photo/url')).status).toBe(404);
      expect((await b.client.delete('/v1/candidate-account/photo')).status).toBe(404);
      expect((await profileOf(b.client)).photo).toBeNull();
      expect(storage().objects.has(keyA ?? '')).toBe(true);
      // Un id de cuenta en la ruta no existe como ruta.
      const idA = (await profileOf(a.client)).id;
      expect((await b.client.get(`/v1/candidate-account/photo/${idA}`)).status).toBe(404);

      // Sin sesión de candidato o con la de empresa: 401 (antes de leer bytes).
      const anon = new HttpClient(t.baseUrl);
      expect((await anon.get('/v1/candidate-account/photo/url')).status).toBe(401);
      expect((await upload(anon, await image('png'), 'image/png')).status).toBe(401);
      expect((await owner.client.get('/v1/candidate-account/photo/url')).status).toBe(401);
      expect((await owner.client.post('/v1/candidate-account/photo/google')).status).toBe(401);
      expect((await owner.client.delete('/v1/candidate-account/photo')).status).toBe(401);
    });
  });

  describe('use my Google photo', () => {
    it('stores the allowlisted picture at sign-in and copies it once on request', async () => {
      const { client, email } = await signInWithGoogle(GOOGLE_PICTURE);
      const [row] = await sql<{ googlePictureUrl: string | null }>(
        'SELECT "googlePictureUrl" FROM "CandidateAccount" WHERE email = $1',
        [email],
      );
      // Sufijo de tamaño cambiado a 512 px (mismo host y ruta).
      expect(row?.googlePictureUrl).toBe(GOOGLE_PICTURE_512);
      const before = await profileOf(client);
      expect(before.googlePhotoAvailable).toBe(true);
      expect(before.photo).toBeNull();
      // La exportación incluye la dirección guardada (el aviso dice que se guarda).
      const exported = candidateDataExportSchema.parse(
        await (await client.get('/v1/candidate-account/export')).json(),
      );
      expect(exported.googlePhotoUrl).toBe(GOOGLE_PICTURE_512);
      // Entrar no descarga nada.
      expect(photoFetch.calls).toHaveLength(0);

      const png = await image('png', 512, 512);
      photoFetch.respond = () =>
        new Response(png, {
          status: 200,
          headers: { 'content-type': 'image/png', 'content-length': String(png.byteLength) },
        });
      const res = await client.post('/v1/candidate-account/photo/google');
      expect(res.status).toBe(200);
      const profile = candidateAccountProfileSchema.parse(await res.json());
      expect(profile.photo).not.toBeNull();
      expect(photoFetch.calls).toHaveLength(1);
      expect(photoFetch.calls[0]?.url).toBe(GOOGLE_PICTURE_512);
      expect(photoFetch.calls[0]?.init.redirect).toBe('manual');
      expect(photoFetch.calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
      const stored = storage().objects.get((await photoKey(email)) ?? '');
      expect(stored?.contentType).toBe('image/webp');
      expect((await sharp(Buffer.from(stored?.body ?? [])).metadata()).width).toBe(256);
      // La URL de Google nunca viaja al cliente.
      expect(JSON.stringify(profile)).not.toContain('googleusercontent');
    });

    it('never stores (or fetches) a picture outside the allowlist', async () => {
      for (const picture of [
        'https://evil.example/photo.png',
        'http://lh3.googleusercontent.com/a/x=s96-c',
        'https://lh3.googleusercontent.com.evil.test/a/x',
        'https://lh4.googleusercontent.com/a/x',
        'https://user:pass@lh3.googleusercontent.com/a/x',
        'https://lh3.googleusercontent.com:8443/a/x',
        `https://lh3.googleusercontent.com/${'a'.repeat(2100)}`,
        'javascript:alert(1)',
      ]) {
        const { client, email } = await signInWithGoogle(picture);
        const [row] = await sql<{ googlePictureUrl: string | null }>(
          'SELECT "googlePictureUrl" FROM "CandidateAccount" WHERE email = $1',
          [email],
        );
        expect(row?.googlePictureUrl).toBeNull();
        expect((await profileOf(client)).googlePhotoAvailable).toBe(false);
        expect((await client.post('/v1/candidate-account/photo/google')).status).toBe(409);
      }
      expect(photoFetch.calls).toHaveLength(0);
      // Y la base tampoco lo admite (CHECK, defensa en profundidad).
      const { email } = await signInWithGoogle(GOOGLE_PICTURE);
      await expect(
        sql(
          `UPDATE "CandidateAccount" SET "googlePictureUrl" = 'https://evil.example/x' WHERE email = $1`,
          [email],
        ),
      ).rejects.toThrow(/CandidateAccount_photo_check/);
      await expect(
        sql(`UPDATE "CandidateAccount" SET "photoKey" = 'org/candidates/x.webp' WHERE email = $1`, [
          email,
        ]),
      ).rejects.toThrow(/CandidateAccount_photo_check/);
    });

    it('refreshes the picture on every Google sign-in of a linked account, clearing it when invalid', async () => {
      const { email, sub } = await signInWithGoogle(GOOGLE_PICTURE);
      expect(await googlePictureOf(email)).toBe(GOOGLE_PICTURE_512);

      const other = 'https://lh3.googleusercontent.com/a/other-photo=s96-c';
      const again = await signInWithGoogle(other, { sub, email });
      expect(await googlePictureOf(email)).toBe(other.replace('=s96-c', '=s512-c'));
      expect((await profileOf(again.client)).googlePhotoAvailable).toBe(true);

      const invalid = await signInWithGoogle('https://evil.example/x.png', { sub, email });
      expect(await googlePictureOf(email)).toBeNull();
      expect((await profileOf(invalid.client)).googlePhotoAvailable).toBe(false);

      const missing = await signInWithGoogle(GOOGLE_PICTURE, { sub, email });
      expect(await googlePictureOf(email)).toBe(GOOGLE_PICTURE_512);
      await signInWithGoogle(undefined, { sub, email });
      expect(await googlePictureOf(email)).toBeNull();
      expect((await profileOf(missing.client)).googlePhotoAvailable).toBe(false);
      expect(photoFetch.calls).toHaveLength(0);
    });

    it('linking Google to a magic-link account by email stores the picture', async () => {
      const { client, email } = await signIn();
      expect((await profileOf(client)).googlePhotoAvailable).toBe(false);
      const linked = await signInWithGoogle(GOOGLE_PICTURE, { email });
      expect(await googlePictureOf(email)).toBe(GOOGLE_PICTURE_512);
      expect((await profileOf(linked.client)).googlePhotoAvailable).toBe(true);
    });

    it('is only for Google accounts', async () => {
      const { client } = await signIn();
      expect((await profileOf(client)).googlePhotoAvailable).toBe(false);
      expect((await client.post('/v1/candidate-account/photo/google')).status).toBe(409);
      expect(photoFetch.calls).toHaveLength(0);
    });

    it('refuses redirects, oversize bodies and non-image responses without storing anything', async () => {
      const { client, email } = await signInWithGoogle(GOOGLE_PICTURE);
      const png = await image('png', 300, 300);
      const cases: (() => Response)[] = [
        // Redirección (aunque apunte a Google): no se sigue.
        () =>
          new Response(null, {
            status: 302,
            headers: { location: 'https://lh3.googleusercontent.com/other' },
          }),
        () => new Response(null, { status: 301, headers: { location: 'http://169.254.169.254/' } }),
        // Content-Length sobre el tope.
        () =>
          new Response(png, {
            status: 200,
            headers: {
              'content-type': 'image/png',
              'content-length': String(CANDIDATE_PHOTO_MAX_BYTES + 1),
            },
          }),
        // Sin Content-Length pero el cuerpo pasa del tope (se corta en streaming).
        () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(CANDIDATE_PHOTO_MAX_BYTES));
                controller.enqueue(new Uint8Array(1024));
                controller.close();
              },
            }),
            { status: 200, headers: { 'content-type': 'image/png' } },
          ),
        // Tipo no admitido o que no coincide con los bytes.
        () =>
          new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }),
        () => new Response(png, { status: 200, headers: { 'content-type': 'image/jpeg' } }),
        () => new Response(null, { status: 404 }),
      ];
      for (const respond of cases) {
        photoFetch.respond = respond;
        const res = await client.post('/v1/candidate-account/photo/google');
        expect(res.status).toBe(502);
        expect(JSON.stringify(await res.json())).not.toContain('googleusercontent');
      }
      expect(photoFetch.calls).toHaveLength(cases.length);
      expect(await photoKey(email)).toBeNull();
    });

    it('a fetch error (timeout or network) is a controlled 502', async () => {
      const { client } = await signInWithGoogle(GOOGLE_PICTURE);
      photoFetch.respond = () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      };
      expect((await client.post('/v1/candidate-account/photo/google')).status).toBe(502);
    });
  });

  describe('privacy', () => {
    it('the export includes the photo (signed URL) and deleting the account purges its whole folder', async () => {
      const { client, email } = await signIn();
      expect((await upload(client, await image('jpeg'), 'image/jpeg')).status).toBe(200);
      const key = await photoKey(email);
      const exported = candidateDataExportSchema.parse(
        await (await client.get('/v1/candidate-account/export')).json(),
      );
      expect(exported.photoFile?.url).toContain(encodeURIComponent(key ?? ''));
      expect(exported.photoFile?.updatedAt).toBeDefined();
      // Sin Google vinculado no hay dirección de foto de Google.
      expect(exported.googlePhotoUrl).toBeNull();

      // Un resto sin fila que lo apunte (p. ej. un borrado de R2 que falló al reemplazar la foto).
      const [account] = await sql<{ id: string }>(
        'SELECT id FROM "CandidateAccount" WHERE email = $1',
        [email],
      );
      const leftover = `candidate-accounts/${account?.id ?? ''}/photo-leftover.webp`;
      await storage().put({ key: leftover, body: new Uint8Array([1]), contentType: 'image/webp' });

      const res = await client.post('/v1/candidate-account/delete', { confirmEmail: email });
      expect(res.status).toBe(204);
      expect(storage().objects.has(key ?? '')).toBe(false);
      expect(storage().objects.has(leftover)).toBe(false);
      expect(await sql('SELECT 1 FROM "CandidateAccount" WHERE email = $1', [email])).toHaveLength(
        0,
      );
    });

    it('companies never receive the photo: not on apply nor in any recruiter payload', async () => {
      const { client, email } = await signInWithGoogle(GOOGLE_PICTURE);
      expect(
        (await client.upload('/v1/candidate-account/cv/es', cvForm({}, { bytes: tinyPdf('cv') })))
          .status,
      ).toBe(200);
      expect((await upload(client, await image('jpeg'), 'image/jpeg')).status).toBe(200);
      const key = await photoKey(email);
      const applied = await client.post(`/v1/careers/${slug}/jobs/${job.id}/applications/account`, {
        consent: true,
        consentVersion: CAREERS_CONSENT_VERSION,
        turnstileToken: 'valid-token',
        locale: 'es',
      });
      expect(applied.status).toBe(201);
      expect(JSON.stringify(await applied.json())).not.toMatch(/photo|picture/i);
      await t.queue.drain();

      // Ningún objeto nuevo de la empresa es una copia de la foto (solo el CV se copia).
      const orgObjects = [...storage().objects.entries()].filter(([k]) =>
        k.startsWith(`${orgId}/`),
      );
      expect(orgObjects.length).toBeGreaterThan(0);
      for (const [, object] of orgObjects) expect(object.contentType).not.toMatch(/^image\//);

      const list = await owner.client.get(`/v1/orgs/${orgId}/applications?jobId=${job.id}`);
      const listText = await list.text();
      expect(list.status).toBe(200);
      expect(listText).toContain(email);
      const { items } = JSON.parse(listText) as { items: { id: string; email: string }[] };
      const app = items.find((item) => item.email === email);
      const detail = await (
        await owner.client.get(`/v1/orgs/${orgId}/applications/${app?.id ?? ''}`)
      ).text();
      const candidates = await (await owner.client.get(`/v1/orgs/${orgId}/candidates`)).text();
      expect(candidates).toContain(email);
      const { items: candidateItems } = JSON.parse(candidates) as {
        items: { id: string; email: string }[];
      };
      const cand = candidateItems.find((item) => item.email === email);
      const candidateDetail = await (
        await owner.client.get(`/v1/orgs/${orgId}/candidates/${cand?.id ?? ''}`)
      ).text();
      for (const payload of [listText, detail, candidates, candidateDetail]) {
        // Ni el campo, ni la llave, ni la URL firmada o la de Google.
        expect(payload).not.toMatch(/photo|picture|avatarUrl/i);
        expect(payload).not.toContain(key ?? '');
        expect(payload).not.toContain('candidate-accounts/');
        expect(payload).not.toContain('googleusercontent');
      }

      // Ninguna tabla de empresa tiene una columna de foto: solo CandidateAccount.
      const columns = await sql<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND (column_name ILIKE '%photo%' OR column_name ILIKE '%picture%')`,
      );
      expect(new Set(columns.map((c) => c.table_name))).toEqual(new Set(['CandidateAccount']));
    });
  });
});
