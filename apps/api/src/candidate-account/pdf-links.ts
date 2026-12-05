import { APPLICATION_LINK_MAX, candidateLinkSchema } from '@hiremind/shared';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFString,
  ParseSpeeds,
} from 'pdf-lib';

/**
 * Hipervínculos de un PDF (anotaciones /Link con acción /URI) para "Importar desde CV": un CV que
 * muestra "LinkedIn | GitHub" como texto enlazado no deja ver la URL en el texto visible.
 *
 * Seguridad (OWASP):
 * - Nunca se visita ninguna URL (sin SSRF): solo se leen cadenas del archivo.
 * - pdf-lib solo parsea objetos: sin worker, sin red, sin fuentes, sin eval ni JavaScript del PDF.
 * - Solo http(s) con dominio (candidateLinkSchema): javascript:, mailto:, file:, data: se descartan.
 * - Trabajo acotado: páginas, anotaciones por página, cantidad y largo de links, y un tiempo máximo.
 *   Un PDF malformado o cifrado devuelve [] y la importación sigue sin links.
 */

export interface PdfLink {
  readonly url: string;
  /** Texto alternativo del enlace (/Contents) si el PDF lo trae; null si no. */
  readonly text: string | null;
}

export const PDF_LINKS_MAX = 20;
export const PDF_LINK_PAGES_MAX = 10;
export const PDF_LINK_ANNOTS_PER_PAGE_MAX = 200;
export const PDF_LINK_TEXT_MAX = 80;
export const PDF_LINKS_TIMEOUT_MS = 2_000;

const LINK = PDFName.of('Link');
const URI = PDFName.of('URI');
const SUBTYPE = PDFName.of('Subtype');
const ACTION = PDFName.of('A');
const ACTION_TYPE = PDFName.of('S');
const CONTENTS = PDFName.of('Contents');

// Caracteres de control y separadores de línea/párrafo Unicode.
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/gu;

/** Texto de una cadena PDF (literal o hexadecimal); cualquier otro tipo no cuenta. */
function textOf(value: unknown): string | null {
  if (value instanceof PDFString || value instanceof PDFHexString) return value.decodeText();
  return null;
}

/**
 * Normaliza un destino: sin espacios ni caracteres de control, solo http(s) con dominio y dentro
 * del largo de los links del perfil. Devuelve la forma canónica de URL (para quitar duplicados).
 */
export function normalizePdfLink(raw: string): string | null {
  const trimmed = raw.replace(CONTROL, '').trim();
  if (trimmed.length === 0 || trimmed.length > APPLICATION_LINK_MAX) return null;
  if (!candidateLinkSchema.safeParse(trimmed).success) return null;
  let href: string;
  try {
    href = new URL(trimmed).href;
  } catch {
    return null;
  }
  // La forma canónica también debe cumplir el contrato (p. ej. el largo tras codificar).
  return candidateLinkSchema.safeParse(href).success ? href : null;
}

function linkText(annot: PDFDict): string | null {
  const text = textOf(annot.lookup(CONTENTS))
    ?.replace(CONTROL, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PDF_LINK_TEXT_MAX)
    .trim();
  return text !== undefined && text.length > 0 ? text : null;
}

async function collect(bytes: Uint8Array): Promise<PdfLink[]> {
  const doc = await PDFDocument.load(bytes, {
    ignoreEncryption: true,
    updateMetadata: false,
    throwOnInvalidObject: false,
    // Cede el hilo cada pocos objetos: el tiempo máximo puede cortar la espera.
    parseSpeed: ParseSpeeds.Slow,
  });
  const found = new Map<string, PdfLink>();
  for (const page of doc.getPages().slice(0, PDF_LINK_PAGES_MAX)) {
    let annots: PDFArray | undefined;
    try {
      annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    } catch {
      continue;
    }
    if (annots === undefined) continue;
    const count = Math.min(annots.size(), PDF_LINK_ANNOTS_PER_PAGE_MAX);
    for (let index = 0; index < count; index += 1) {
      // Una anotación rota no tumba las demás.
      try {
        const annot = annots.lookup(index);
        if (!(annot instanceof PDFDict) || annot.lookup(SUBTYPE) !== LINK) continue;
        const action = annot.lookup(ACTION);
        if (!(action instanceof PDFDict) || action.lookup(ACTION_TYPE) !== URI) continue;
        const raw = textOf(action.lookup(URI));
        if (raw === null) continue;
        const url = normalizePdfLink(raw);
        if (url === null) continue;
        const existing = found.get(url);
        if (existing === undefined) {
          found.set(url, { url, text: linkText(annot) });
        } else if (existing.text === null) {
          found.set(url, { url, text: linkText(annot) });
        }
        if (found.size >= PDF_LINKS_MAX) return [...found.values()];
      } catch {
        continue;
      }
    }
  }
  return [...found.values()];
}

/**
 * Extrae los hipervínculos http(s) del PDF (ya validado por tipo, firma y tamaño). Nunca lanza:
 * ante cualquier error o al pasar el tiempo máximo devuelve [].
 */
export async function extractPdfLinks(
  bytes: Uint8Array,
  timeoutMs = PDF_LINKS_TIMEOUT_MS,
): Promise<PdfLink[]> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<PdfLink[]>((resolve) => {
    timer = setTimeout(() => {
      resolve([]);
    }, timeoutMs);
  });
  try {
    return await Promise.race([collect(bytes).catch(() => []), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
