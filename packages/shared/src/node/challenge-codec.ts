import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { z } from 'zod';
import {
  GENERATED_BUNDLE_MAX_BYTES,
  generatedFileSchema,
  type GeneratedFile,
} from '../challenge.js';

/**
 * Formatos compartidos entre apps/api y apps/runner (solo Node: no importar desde la web).
 *
 * Paquete de archivos (workspace "bundle" y tests ocultos):
 *   gzip(JSON.stringify({ v: 1, files: GeneratedFile[] }))
 * El runner superpone `files` sobre su copia de la plantilla. Un paquete vacío (`files: []`)
 * es la plantilla tal cual (validación VALIDATE_TEMPLATE).
 *
 * Tests ocultos cifrados (lo que vive en R2):
 *   "hm1." + base64url( iv(12 bytes) | ciphertext | authTag(16 bytes) )
 * con AES-256-GCM sobre el paquete gzip, llave HIDDEN_TESTS_KEY (32 bytes en base64).
 * El AAD es el id del reto: un blob cifrado no se puede mover de un reto a otro.
 */

const bundleSchema = z.object({ v: z.literal(1), files: z.array(generatedFileSchema).max(60) });
const PREFIX = 'hm1.';

export function encodeBundle(files: readonly GeneratedFile[]): Buffer {
  const json = JSON.stringify({ v: 1, files });
  if (Buffer.byteLength(json) > GENERATED_BUNDLE_MAX_BYTES) throw new Error('bundle_too_large');
  return gzipSync(json);
}

export function decodeBundle(data: Buffer): GeneratedFile[] {
  // Tope al descomprimir: evita bombas gzip.
  const json = gunzipSync(data, { maxOutputLength: GENERATED_BUNDLE_MAX_BYTES });
  const parsed = bundleSchema.parse(JSON.parse(json.toString('utf8')));
  const seen = new Set<string>();
  for (const f of parsed.files) {
    if (seen.has(f.path)) throw new Error('bundle_duplicate_path');
    seen.add(f.path);
  }
  return parsed.files;
}

function keyFrom(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== 32) throw new Error('hidden_tests_key_invalid');
  return key;
}

export function encryptHiddenTests(
  files: readonly GeneratedFile[],
  base64Key: string,
  challengeId: string,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(base64Key), iv);
  cipher.setAAD(Buffer.from(challengeId, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(encodeBundle(files)), cipher.final()]);
  return PREFIX + Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString('base64url');
}

export function decryptHiddenTests(
  blob: string,
  base64Key: string,
  challengeId: string,
): GeneratedFile[] {
  if (!blob.startsWith(PREFIX)) throw new Error('hidden_tests_format');
  const raw = Buffer.from(blob.slice(PREFIX.length), 'base64url');
  if (raw.length < 12 + 16 + 1) throw new Error('hidden_tests_format');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(base64Key), iv);
  decipher.setAAD(Buffer.from(challengeId, 'utf8'));
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([
    decipher.update(raw.subarray(12, raw.length - 16)),
    decipher.final(),
  ]);
  return decodeBundle(plain);
}

/**
 * Firma HMAC de llamadas servidor a servidor (mismo esquema que INTERNAL_SIGNATURE_HEADER):
 *   t=<unix segundos>,v1=<hex HMAC-SHA256(secret, `${t}.${rawBody}`)>
 */
export function signBody(
  secret: string,
  rawBody: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const v1 = createHmac('sha256', secret).update(`${nowSeconds}.${rawBody}`).digest('hex');
  return `t=${nowSeconds},v1=${v1}`;
}

export function verifyBodySignature(
  secret: string,
  rawBody: string,
  header: string | undefined,
  maxSkewSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!header) return false;
  const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header);
  if (!match) return false;
  const t = Number(match[1]);
  if (Math.abs(nowSeconds - t) > maxSkewSeconds) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  const given = Buffer.from(match[2] ?? '', 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
