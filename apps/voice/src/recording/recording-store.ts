import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { VoiceEnv } from '@hiremind/shared';

/** Dónde se guardan las grabaciones (interfaz: los tests usan uno en memoria). */
export interface RecordingStore {
  /** Sube a `key` exactamente (la clave la decide la API, nunca el cliente). */
  put(key: string, body: Buffer, contentType: string): Promise<void>;
}

/** S3 compatible: SeaweedFS en local, Cloudflare R2 en producción. */
export class S3RecordingStore implements RecordingStore {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(
    env: Pick<
      VoiceEnv,
      | 'S3_ENDPOINT'
      | 'S3_REGION'
      | 'S3_BUCKET'
      | 'S3_ACCESS_KEY_ID'
      | 'S3_SECRET_ACCESS_KEY'
      | 'S3_FORCE_PATH_STYLE'
    >,
  ) {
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
      maxAttempts: 3,
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.length,
      }),
    );
  }
}
