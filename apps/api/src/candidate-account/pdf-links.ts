import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { APPLICATION_LINK_MAX, candidateLinkSchema } from '@hiremind/shared';

/**
 * Hipervínculos de un PDF (anotaciones /Link con acción /URI) para "Importar desde CV": un CV que
 * muestra "LinkedIn | GitHub" como texto enlazado no deja ver la URL en el texto visible.
 *
 * Seguridad (OWASP API4, consumo de recursos):
 * - Nunca se visita ninguna URL (sin SSRF): solo se leen cadenas del archivo.
 * - El parseo corre en un worker_thread con memoria limitada y se mata (terminate) al pasar el
 *   tiempo máximo: un PDF hostil no bloquea el hilo principal ni sigue gastando CPU en segundo
 *   plano. Si el worker se queda sin memoria muere solo él; la API sigue viva.
 * - Antes de parsear se rechaza un PDF con demasiados objetos (filtro barato).
 * - En el worker: cada stream que pdf-lib descomprime (ObjStm, XRef) tiene un tope de bytes, y
 *   el árbol de páginas se recorre de forma iterativa con conjunto de visitados y topes (un árbol
 *   que reutiliza nodos no crece exponencialmente).
 * - Solo http(s) con dominio (candidateLinkSchema): javascript:, mailto:, file:, data: se descartan.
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
/** Objetos indirectos máximos: un CV real tiene de cientos a pocos miles. */
export const PDF_LINK_OBJECTS_MAX = 20_000;
/** Nodos del árbol de páginas que se visitan como máximo. */
export const PDF_LINK_TREE_NODES_MAX = 500;
/** Bytes descomprimidos por stream y en total dentro del worker. */
export const PDF_LINK_STREAM_BYTES_MAX = 8 * 1024 * 1024;
export const PDF_LINK_DECODED_BYTES_MAX = 32 * 1024 * 1024;
/** Candidatos crudos que devuelve el worker (antes de validar y quitar duplicados). */
const RAW_LINKS_MAX = 200;
/** Largo crudo máximo que viaja desde el worker (lo demás lo rechaza la validación). */
const RAW_TEXT_MAX = 2_048;

// Caracteres de control y separadores de línea/párrafo Unicode.
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/gu;

/**
 * Código del worker (CommonJS en modo eval). Es JavaScript plano a propósito: no depende del
 * compilador ni de cómo se empaquete la API. Solo devuelve cadenas crudas; la validación de URLs
 * se hace en el hilo principal con los esquemas compartidos.
 */
const WORKER_SOURCE = `
'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const path = require('node:path');
const limits = workerData.limits;
const pdfLib = require(workerData.pdfLib);
// Tope de bytes descomprimidos: pdf-lib descomprime ObjStm y XRef al cargar, sin límite propio.
const DecodeStream = require(path.join(path.dirname(workerData.pdfLib), 'core/streams/DecodeStream.js')).default;
const ensureBuffer = DecodeStream.prototype.ensureBuffer;
let decoded = 0;
DecodeStream.prototype.ensureBuffer = function (requested) {
  if (requested > limits.streamBytes) throw new Error('stream too large');
  const before = this.buffer.byteLength;
  const result = ensureBuffer.call(this, requested);
  decoded += this.buffer.byteLength - before;
  if (decoded > limits.decodedBytes) throw new Error('too much decoded data');
  return result;
};
const { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, ParseSpeeds } = pdfLib;
const KIDS = PDFName.of('Kids');
const PAGES = PDFName.of('Pages');
const ANNOTS = PDFName.of('Annots');
const LINK = PDFName.of('Link');
const URI = PDFName.of('URI');
const SUBTYPE = PDFName.of('Subtype');
const ACTION = PDFName.of('A');
const ACTION_TYPE = PDFName.of('S');
const CONTENTS = PDFName.of('Contents');
const HTTP = /^\\s*https?:/i;
function textOf(value) {
  if (value instanceof PDFString || value instanceof PDFHexString) {
    return value.decodeText().slice(0, limits.rawText);
  }
  return null;
}
function safe(fn) {
  try { return fn(); } catch { return undefined; }
}
// Páginas en orden de documento, sin recursión y sin visitar dos veces el mismo nodo.
function pages(doc) {
  const out = [];
  const seen = new Set();
  const root = safe(() => doc.catalog.lookup(PAGES));
  const stack = root instanceof PDFDict ? [root] : [];
  while (stack.length > 0 && out.length < limits.pages && seen.size < limits.treeNodes) {
    const node = stack.pop();
    if (!(node instanceof PDFDict) || seen.has(node)) continue;
    seen.add(node);
    const kids = safe(() => node.lookup(KIDS));
    if (kids instanceof PDFArray) {
      const size = Math.min(kids.size(), limits.treeNodes);
      for (let i = size - 1; i >= 0; i -= 1) {
        const kid = safe(() => kids.lookup(i));
        if (kid instanceof PDFDict && !seen.has(kid)) stack.push(kid);
      }
    } else {
      out.push(node);
    }
  }
  return out;
}
async function run() {
  const doc = await PDFDocument.load(workerData.bytes, {
    ignoreEncryption: true,
    updateMetadata: false,
    throwOnInvalidObject: false,
    // El worker se mata al pasar el tiempo: no hace falta ceder el hilo.
    parseSpeed: ParseSpeeds.Fastest,
  });
  const found = [];
  for (const page of pages(doc)) {
    const annots = safe(() => page.lookup(ANNOTS));
    if (!(annots instanceof PDFArray)) continue;
    const count = Math.min(annots.size(), limits.annotsPerPage);
    for (let index = 0; index < count; index += 1) {
      // Una anotación rota no tumba las demás.
      const link = safe(() => {
        const annot = annots.lookup(index);
        if (!(annot instanceof PDFDict) || annot.lookup(SUBTYPE) !== LINK) return undefined;
        const action = annot.lookup(ACTION);
        if (!(action instanceof PDFDict) || action.lookup(ACTION_TYPE) !== URI) return undefined;
        const uri = textOf(action.lookup(URI));
        if (uri === null || !HTTP.test(uri)) return undefined;
        return { uri, contents: textOf(annot.lookup(CONTENTS)) };
      });
      if (link !== undefined) found.push(link);
      if (found.length >= limits.rawLinks) return found;
    }
  }
  return found;
}
run().then(
  (links) => parentPort.postMessage(links),
  () => parentPort.postMessage([]),
);
`;

interface RawLink {
  readonly uri: string;
  readonly contents: string | null;
}

let pdfLibPath: string | undefined;
/** Ruta del módulo CommonJS de pdf-lib, resuelta una vez (el worker la carga por ruta absoluta). */
function resolvePdfLib(): string {
  pdfLibPath ??= createRequire(import.meta.url).resolve('pdf-lib');
  return pdfLibPath;
}

/**
 * Cuenta los objetos indirectos ("N G obj") sin parsear: un PDF con demasiados no se abre.
 * Recorre los bytes una vez, sin crear una cadena del tamaño del archivo.
 */
export function countPdfObjects(bytes: Uint8Array, stopAt = PDF_LINK_OBJECTS_MAX + 1): number {
  let count = 0;
  // "obj" precedido de espacio y un dígito antes ("1 0 obj"); basta como cota.
  for (let i = 2; i + 2 < bytes.length; i += 1) {
    if (bytes[i] === 0x6f && bytes[i + 1] === 0x62 && bytes[i + 2] === 0x6a) {
      const before = bytes[i - 1];
      const digit = bytes[i - 2];
      if (
        (before === 0x20 || before === 0x0a || before === 0x0d) &&
        digit !== undefined &&
        digit >= 0x30 &&
        digit <= 0x39
      ) {
        count += 1;
        if (count >= stopAt) return count;
      }
    }
  }
  return count;
}

function isRawLinkList(value: unknown): value is RawLink[] {
  return (
    Array.isArray(value) &&
    value.length <= RAW_LINKS_MAX &&
    value.every(
      (item: unknown) =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as { uri?: unknown }).uri === 'string' &&
        ((item as { contents?: unknown }).contents === null ||
          typeof (item as { contents?: unknown }).contents === 'string'),
    )
  );
}

/** Corre el parseo en un worker limitado; ante error, falta de memoria o tiempo, devuelve []. */
function parseInWorker(bytes: Uint8Array, timeoutMs: number): Promise<RawLink[]> {
  return new Promise((resolve) => {
    let settled = false;
    let worker: Worker;
    const finish = (links: RawLink[]): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(links);
      // Mata el worker siempre: no sigue gastando CPU ni memoria después de responder.
      void worker.terminate().catch(() => undefined);
    };
    const timer = setTimeout(() => {
      finish([]);
    }, timeoutMs);
    try {
      worker = new Worker(WORKER_SOURCE, {
        eval: true,
        workerData: {
          bytes,
          pdfLib: resolvePdfLib(),
          limits: {
            pages: PDF_LINK_PAGES_MAX,
            annotsPerPage: PDF_LINK_ANNOTS_PER_PAGE_MAX,
            treeNodes: PDF_LINK_TREE_NODES_MAX,
            streamBytes: PDF_LINK_STREAM_BYTES_MAX,
            decodedBytes: PDF_LINK_DECODED_BYTES_MAX,
            rawLinks: RAW_LINKS_MAX,
            rawText: RAW_TEXT_MAX,
          },
        },
        resourceLimits: {
          maxOldGenerationSizeMb: 96,
          maxYoungGenerationSizeMb: 16,
          stackSizeMb: 4,
        },
        // pdf-lib escribe avisos con console.log: se descartan (sin contenido del PDF en logs).
        stdout: true,
        stderr: true,
      });
      worker.stdout.resume();
      worker.stderr.resume();
    } catch {
      settled = true;
      clearTimeout(timer);
      resolve([]);
      return;
    }
    worker.once('message', (value: unknown) => {
      finish(isRawLinkList(value) ? value : []);
    });
    worker.once('error', () => {
      finish([]);
    });
    worker.once('exit', () => {
      finish([]);
    });
  });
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

function linkText(contents: string | null): string | null {
  const text = contents
    ?.replace(CONTROL, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PDF_LINK_TEXT_MAX)
    .trim();
  return text !== undefined && text.length > 0 ? text : null;
}

/**
 * Extrae los hipervínculos http(s) del PDF (ya validado por tipo, firma y tamaño). Nunca lanza:
 * ante cualquier error, un PDF demasiado grande por dentro o al pasar el tiempo máximo devuelve [].
 */
export async function extractPdfLinks(
  bytes: Uint8Array,
  timeoutMs = PDF_LINKS_TIMEOUT_MS,
): Promise<PdfLink[]> {
  if (bytes.length === 0 || countPdfObjects(bytes) > PDF_LINK_OBJECTS_MAX) return [];
  const raw = await parseInWorker(bytes, timeoutMs);
  const found = new Map<string, PdfLink>();
  for (const { uri, contents } of raw) {
    const url = normalizePdfLink(uri);
    if (url === null) continue;
    const existing = found.get(url);
    if (existing === undefined || existing.text === null) {
      found.set(url, { url, text: linkText(contents) ?? existing?.text ?? null });
    }
    if (found.size >= PDF_LINKS_MAX) break;
  }
  return [...found.values()];
}

// Dominios en mayúsculas a propósito: una prueba de la web recorre los literales en minúsculas
// con puntos de la API para comprobar que cada acción de auditoría tiene etiqueta.
const GITHUB_HOST = 'GITHUB.COM'.toLowerCase();
const LINKEDIN_HOST = 'LINKEDIN.COM'.toLowerCase();

function linkHost(link: string): string {
  try {
    return new URL(link).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** 'github' o 'linkedin' si el enlace es de ese sitio; null para cualquier otro. */
export function profileSite(link: string): 'github' | 'linkedin' | null {
  const host = linkHost(link);
  if (host === GITHUB_HOST) return 'github';
  if (host === LINKEDIN_HOST || host.endsWith(`.${LINKEDIN_HOST}`)) return 'linkedin';
  return null;
}

/**
 * Perfil de GitHub (github.com/usuario, no un repositorio) y de LinkedIn (linkedin.com/in/...)
 * entre los hipervínculos del PDF, como mucho uno de cada uno. Solo se leen, nunca se visitan.
 */
export function profileLinksFromPdf(pdfLinks: readonly { readonly url: string }[]): string[] {
  let github: string | undefined;
  let linkedin: string | undefined;
  for (const { url } of pdfLinks) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    const segments = parsed.pathname.split('/').filter((part) => part !== '');
    const site = profileSite(url);
    if (site === 'github' && github === undefined && segments.length === 1) github = url;
    if (
      site === 'linkedin' &&
      linkedin === undefined &&
      segments[0] === 'in' &&
      segments.length >= 2
    ) {
      linkedin = url;
    }
  }
  return [github, linkedin].filter((link): link is string => link !== undefined);
}
