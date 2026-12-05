import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { CANDIDATE_CV_LANGUAGES, type ApiEnv, type Locale } from '@hiremind/shared';
import { API_ENV } from '../config.js';

export interface PutObjectInput {
  key: string;
  body: Uint8Array;
  contentType: string;
  /** Cabecera Content-Disposition con la que se servirá el objeto. */
  contentDisposition?: string;
  /** Cabecera Cache-Control con la que se servirá el objeto (p. ej. la foto, de llave única). */
  cacheControl?: string;
}

/**
 * Archivos detrás de una interfaz: S3 compatible (SeaweedFS en local, Cloudflare R2 en producción)
 * o en memoria en los tests. Las llaves las genera el servidor, nunca el cliente.
 */
export abstract class StorageService {
  abstract put(input: PutObjectInput): Promise<void>;
  abstract get(key: string): Promise<Uint8Array>;
  abstract delete(key: string): Promise<void>;
  /**
   * Borra todos los objetos bajo `prefix`. Solo para prefijos que arma el servidor (ver
   * `candidateAccountPrefix`); nunca con texto del usuario.
   */
  abstract deletePrefix(prefix: string): Promise<void>;
  /** URL firmada de solo lectura que expira en `ttlSeconds`. */
  abstract signedGetUrl(key: string, ttlSeconds: number): Promise<string>;
}

const UUID = /^[0-9a-f-]{36}$/i;

/** Llave aleatoria de un CV: `<orgId>/candidates/<uuid>.pdf`. Nada sale de la entrada del usuario. */
export function candidateCvKey(orgId: string): string {
  if (!UUID.test(orgId)) throw new Error('Invalid org id for storage key');
  return `${orgId}/candidates/${randomUUID()}.pdf`;
}

/** Careers: CV de una aplicación sin confirmar `<orgId>/applications/<uuid>.pdf` (llave aleatoria). */
export function applicationCvKey(orgId: string): string {
  if (!UUID.test(orgId)) throw new Error('Invalid org id for storage key');
  return `${orgId}/applications/${randomUUID()}.pdf`;
}

/** Careers: logo de la empresa `<orgId>/branding/<uuid>.<ext>` (llave aleatoria, extensión fija). */
export function brandingLogoKey(orgId: string, extension: 'png' | 'jpg' | 'webp'): string {
  if (!UUID.test(orgId)) throw new Error('Invalid org id for storage key');
  return `${orgId}/branding/${randomUUID()}.${extension}`;
}

/**
 * Cuentas de candidato: CV propio de la cuenta por idioma
 * `candidate-accounts/<accountId>/<es|en>-<uuid>.pdf`. Fuera de toda empresa; al aplicar se COPIA a
 * una llave de la empresa (nunca se comparte la llave). El idioma sale de una lista blanca.
 */
export function candidateAccountCvKey(accountId: string, language: Locale): string {
  if (!UUID.test(accountId)) throw new Error('Invalid account id for storage key');
  // Defensa en profundidad: el tipo ya lo garantiza, pero el valor llega de una ruta HTTP.
  if (!(CANDIDATE_CV_LANGUAGES as readonly string[]).includes(language)) {
    throw new Error('Invalid CV language for storage key');
  }
  return `candidate-accounts/${accountId}/${language}-${randomUUID()}.pdf`;
}

/**
 * Carpeta propia de una cuenta de candidato `candidate-accounts/<accountId>/` (CV y foto). Al borrar
 * la cuenta se vacía entera: también limpia restos de borrados fallidos o de carreras.
 */
export function candidateAccountPrefix(accountId: string): string {
  if (!UUID.test(accountId)) throw new Error('Invalid account id for storage key');
  return `candidate-accounts/${accountId}/`;
}

/**
 * Cuentas de candidato: foto de perfil `candidate-accounts/<accountId>/photo-<uuid>.webp`. Llave
 * aleatoria por versión (cada cambio crea una nueva y borra la anterior), fuera de toda empresa:
 * la foto nunca se copia a un tenant.
 */
export function candidateAccountPhotoKey(accountId: string): string {
  if (!UUID.test(accountId)) throw new Error('Invalid account id for storage key');
  return `candidate-accounts/${accountId}/photo-${randomUUID()}.webp`;
}

@Injectable()
export class S3StorageService extends StorageService implements OnModuleInit {
  private readonly logger = new Logger('Storage');
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {
    super();
    this.bucket = env.S3_BUCKET;
    this.client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
      // R2 y SeaweedFS no exigen los checksums CRC32 nuevos del SDK: solo cuando se piden.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  /** Fuera de producción crea el bucket si no existe (en producción el bucket se crea a mano). */
  async onModuleInit(): Promise<void> {
    if (this.env.NODE_ENV === 'production') return;
    try {
      await this.ensureBucket();
    } catch (error) {
      // Sin almacenamiento la API arranca igual; la subida de CV fallará con 500 hasta que exista.
      this.logger.warn(
        `Could not ensure bucket: ${error instanceof Error ? error.name : 'UnknownError'}`,
      );
    }
  }

  async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
  }

  async put(input: PutObjectInput): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
        ContentLength: input.body.byteLength,
        ...(input.contentDisposition === undefined
          ? {}
          : { ContentDisposition: input.contentDisposition }),
        ...(input.cacheControl === undefined ? {} : { CacheControl: input.cacheControl }),
      }),
    );
  }

  async get(key: string): Promise<Uint8Array> {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (result.Body === undefined) throw new Error('Empty object body');
    return result.Body.transformToByteArray();
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async deletePrefix(prefix: string): Promise<void> {
    // Defensa en profundidad: nunca un prefijo vacío o sin carpeta (vaciaría el bucket).
    if (!prefix.endsWith('/') || prefix.length < 2) throw new Error('Invalid storage prefix');
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ...(token === undefined ? {} : { ContinuationToken: token }),
        }),
      );
      const keys = (page.Contents ?? [])
        .map((object) => object.Key)
        .filter((key): key is string => key?.startsWith(prefix) === true);
      // Uno a uno: son pocos por cuenta y evita DeleteObjects (pide checksums que no todo S3 admite).
      for (const key of keys) {
        await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
      }
      token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
    } while (token !== undefined);
  }

  signedGetUrl(key: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: ttlSeconds,
    });
  }
}

/** Almacenamiento en memoria para tests (y para correr la API sin S3 si hiciera falta). */
export class MemoryStorageService extends StorageService {
  readonly objects = new Map<string, PutObjectInput>();

  put(input: PutObjectInput): Promise<void> {
    this.objects.set(input.key, { ...input, body: Uint8Array.from(input.body) });
    return Promise.resolve();
  }

  get(key: string): Promise<Uint8Array> {
    const object = this.objects.get(key);
    if (object === undefined) return Promise.reject(new Error('Object not found'));
    return Promise.resolve(object.body);
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  deletePrefix(prefix: string): Promise<void> {
    if (!prefix.endsWith('/') || prefix.length < 2) {
      return Promise.reject(new Error('Invalid storage prefix'));
    }
    for (const key of [...this.objects.keys()]) {
      if (key.startsWith(prefix)) this.objects.delete(key);
    }
    return Promise.resolve();
  }

  signedGetUrl(key: string, ttlSeconds: number): Promise<string> {
    const expires = String(Math.floor(Date.now() / 1000) + ttlSeconds);
    return Promise.resolve(
      `https://storage.test/${encodeURIComponent(key)}?X-Amz-Expires=${String(ttlSeconds)}&e=${expires}`,
    );
  }
}
