import { CV_MAX_BYTES } from '@hiremind/shared';
import { ApiError } from '../common/api-error.js';

const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');

/** true si los primeros bytes son la firma de un PDF. La extensión y el Content-Type no cuentan. */
export function isPdf(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_MAGIC.byteLength) return false;
  return Buffer.from(bytes.subarray(0, PDF_MAGIC.byteLength)).equals(PDF_MAGIC);
}

/** Rechaza todo lo que no sea un PDF por magic bytes y dentro del tamaño máximo. */
export function assertPdf(bytes: Uint8Array): void {
  if (bytes.byteLength > CV_MAX_BYTES) {
    throw new ApiError(413, 'bad_request', 'The CV is too large');
  }
  if (!isPdf(bytes)) {
    throw new ApiError(415, 'bad_request', 'The CV must be a PDF file');
  }
}
