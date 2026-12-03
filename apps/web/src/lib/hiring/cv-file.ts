import { CV_MAX_BYTES } from '@hiremind/shared';

export type CvFileError = 'empty' | 'type' | 'size' | 'signature';

interface FileLike {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  slice(start?: number, end?: number): Blob;
}

/**
 * Validación rápida en el navegador (tipo PDF por MIME o extensión y tamaño). Es solo comodidad:
 * el servidor vuelve a validar por magic bytes y tamaño, nunca confía en esto.
 */
export function checkCvFile(file: FileLike): CvFileError | null {
  if (file.size === 0) return 'empty';
  const isPdfType = file.type === 'application/pdf';
  const isPdfName = /\.pdf$/i.test(file.name);
  // Algunos sistemas no informan MIME (type vacío): entonces basta la extensión.
  if (!(isPdfType || (file.type === '' && isPdfName))) return 'type';
  if (file.size > CV_MAX_BYTES) return 'size';
  return null;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

/** Comprueba la firma "%PDF-" de los primeros bytes (rechaza un .exe renombrado a .pdf). */
export async function hasPdfSignature(file: FileLike): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, PDF_MAGIC.length).arrayBuffer());
  return PDF_MAGIC.every((byte, i) => head[i] === byte);
}

export async function validateCvFile(file: FileLike): Promise<CvFileError | null> {
  const quick = checkCvFile(file);
  if (quick) return quick;
  return (await hasPdfSignature(file)) ? null : 'signature';
}

/** Tamaño legible en KB/MB con un decimal. */
export function formatBytes(bytes: number, locale: string): string {
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  if (bytes < 1024 * 1024) return `${format.format(bytes / 1024)} KB`;
  return `${format.format(bytes / (1024 * 1024))} MB`;
}

export const CV_MAX_MB = CV_MAX_BYTES / (1024 * 1024);
