import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { tinyPdf } from '../test/fake-ai.js';
import { pdfWithLinks as pdfWith } from '../test/pdf-fixtures.js';
import {
  countPdfObjects,
  extractPdfLinks,
  normalizePdfLink,
  PDF_LINK_PAGES_MAX,
  PDF_LINKS_MAX,
  PDF_LINK_OBJECTS_MAX,
  PDF_LINK_TEXT_MAX,
} from './pdf-links.js';

/** Arma un PDF crudo a partir de cuerpos de objetos (1-based), con su tabla xref. */
function rawPdf(bodies: (string | Buffer)[]): Uint8Array {
  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n')];
  const offsets: number[] = [];
  let length = parts[0]?.length ?? 0;
  bodies.forEach((body, index) => {
    offsets.push(length);
    const chunk = Buffer.concat([
      Buffer.from(`${String(index + 1)} 0 obj\n`),
      typeof body === 'string' ? Buffer.from(body) : body,
      Buffer.from('\nendobj\n'),
    ]);
    parts.push(chunk);
    length += chunk.length;
  });
  const xref = [
    'xref',
    `0 ${String(bodies.length + 1)}`,
    '0000000000 65535 f ',
    ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${String(bodies.length + 1)} /Root 1 0 R >>`,
    'startxref',
    String(length),
    '%%EOF',
  ].join('\n');
  parts.push(Buffer.from(xref));
  return new Uint8Array(Buffer.concat(parts));
}

/** Página con un enlace (objetos page, annot) para los PDFs crudos. */
const LINK_ANNOT =
  '<< /Type /Annot /Subtype /Link /Rect [0 0 10 10] /A << /S /URI /URI (https://kept.test/) >> >>';

describe('extractPdfLinks', () => {
  it('reads http(s) URI link annotations with their alternate text', async () => {
    const pdf = await pdfWith([
      [
        { uri: 'https://www.linkedin.com/in/ana-aspirante', contents: 'LinkedIn' },
        { uri: '  https://github.com/ana  ' },
        { uri: 'http://ana.dev/portfolio', hex: true },
      ],
    ]);
    expect(await extractPdfLinks(pdf)).toEqual([
      { url: 'https://www.linkedin.com/in/ana-aspirante', text: 'LinkedIn' },
      { url: 'https://github.com/ana', text: null },
      { url: 'http://ana.dev/portfolio', text: null },
    ]);
  });

  it('rejects javascript:, mailto:, file:, data:, ftp: and other schemes', async () => {
    const pdf = await pdfWith([
      [
        { uri: 'javascript:alert(1)' },
        { uri: 'JAVASCRIPT:alert(1)' },
        { uri: 'mailto:ana@example.com' },
        { uri: 'file:///etc/passwd' },
        { uri: 'data:text/html,<script>alert(1)</script>' },
        { uri: 'ftp://files.test/cv.pdf' },
        { uri: 'tel:+50370000000' },
        { uri: 'https://' },
        { uri: 'https://localhost/' },
        { uri: 'https://ok.test/' },
      ],
    ]);
    expect((await extractPdfLinks(pdf)).map((link) => link.url)).toEqual(['https://ok.test/']);
  });

  it('ignores non-URI actions and non-link annotations', async () => {
    const pdf = await pdfWith([
      [
        { uri: 'https://launch.test/', action: 'Launch' },
        { uri: 'https://remote.test/', action: 'GoToR' },
        { uri: 'https://note.test/', subtype: 'Text' },
        { action: 'URI' },
        { uri: 'https://kept.test/' },
      ],
    ]);
    expect((await extractPdfLinks(pdf)).map((link) => link.url)).toEqual(['https://kept.test/']);
  });

  it('dedupes across pages, keeping the first text found', async () => {
    const pdf = await pdfWith([
      [{ uri: 'https://github.com/ana' }, { uri: 'https://GITHUB.com/ana' }],
      [{ uri: 'https://github.com/ana', contents: 'GitHub' }],
    ]);
    expect(await extractPdfLinks(pdf)).toEqual([{ url: 'https://github.com/ana', text: 'GitHub' }]);
  });

  it('caps the number of links, the pages read, the text and the URL length', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ uri: `https://site${String(i)}.test/` }));
    expect(await extractPdfLinks(await pdfWith([many]))).toHaveLength(PDF_LINKS_MAX);

    const pages = Array.from({ length: PDF_LINK_PAGES_MAX + 2 }, (_, i) => [
      { uri: `https://page${String(i)}.test/` },
    ]);
    expect(await extractPdfLinks(await pdfWith(pages))).toHaveLength(PDF_LINK_PAGES_MAX);

    const long = await pdfWith([
      [
        { uri: `https://long.test/${'a'.repeat(400)}` },
        { uri: 'https://short.test/', contents: `  ${'x'.repeat(200)}\n` },
      ],
    ]);
    const links = await extractPdfLinks(long);
    expect(links.map((link) => link.url)).toEqual(['https://short.test/']);
    expect(links[0]?.text).toHaveLength(PDF_LINK_TEXT_MAX);
  });

  it('returns no links for malformed, truncated or non-PDF input without throwing', async () => {
    const good = await pdfWith([[{ uri: 'https://github.com/ana' }]]);
    expect(await extractPdfLinks(tinyPdf('broken'))).toEqual([]);
    expect(await extractPdfLinks(new Uint8Array())).toEqual([]);
    expect(await extractPdfLinks(new TextEncoder().encode('%PDF-1.7\n%%EOF'))).toEqual([]);
    expect(await extractPdfLinks(new Uint8Array(4096).fill(0x41))).toEqual([]);
    // Un PDF cortado a la mitad: no lanza (puede o no recuperar algo, nunca un esquema raro).
    const truncated = await extractPdfLinks(good.subarray(0, Math.floor(good.length / 2)));
    for (const link of truncated) expect(link.url).toMatch(/^https?:\/\//);
  });

  it('gives up after the time limit', async () => {
    const pages = Array.from({ length: 80 }, (_, i) => [{ uri: `https://p${String(i)}.test/` }]);
    const pdf = await pdfWith(pages);
    expect(await extractPdfLinks(pdf)).toHaveLength(PDF_LINK_PAGES_MAX);
    expect(await extractPdfLinks(pdf, 0)).toEqual([]);
  });
});

describe('extractPdfLinks with hostile PDFs', () => {
  it('walks a page tree that reuses its nodes (DAG) without exploding', async () => {
    // 6 niveles con 40 hijos que apuntan al mismo nodo: 40^6 hojas si se recorriera entero.
    const levels = 6;
    const bodies: string[] = ['<< /Type /Catalog /Pages 2 0 R >>'];
    for (let level = 0; level < levels; level += 1) {
      const next = 2 + level + 1;
      const kids = Array.from({ length: 40 }, () => `${String(next)} 0 R`).join(' ');
      bodies.push(`<< /Type /Pages /Kids [${kids}] /Count 1 >>`);
    }
    const page = 2 + levels;
    bodies.push(
      `<< /Type /Page /Parent ${String(page - 1)} 0 R /Annots [${String(page + 1)} 0 R] >>`,
    );
    bodies.push(LINK_ANNOT);
    const started = Date.now();
    const links = await extractPdfLinks(rawPdf(bodies));
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(links.map((link) => link.url)).toEqual(['https://kept.test/']);
  });

  it('stops a compressed object stream bomb inside the worker', async () => {
    // 64 MB de espacios comprimidos en unos KB: pdf-lib descomprime los ObjStm al cargar.
    const bomb = deflateSync(Buffer.alloc(64 * 1024 * 1024, 0x20));
    const objStm = Buffer.concat([
      Buffer.from(
        `<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length ${String(bomb.length)} >>\nstream\n`,
      ),
      bomb,
      Buffer.from('\nendstream'),
    ]);
    const pdf = rawPdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /Annots [4 0 R] >>',
      LINK_ANNOT,
      objStm,
    ]);
    const before = process.memoryUsage().rss;
    const started = Date.now();
    const links = await extractPdfLinks(pdf);
    expect(Date.now() - started).toBeLessThan(2_500);
    // El hilo principal no carga con la descompresión (puede o no recuperar el enlace).
    expect(process.memoryUsage().rss - before).toBeLessThan(48 * 1024 * 1024);
    for (const link of links) expect(link.url).toBe('https://kept.test/');
  });

  it('kills a parse that runs past the time limit', async () => {
    const pages = Array.from({ length: 40 }, (_, i) => [{ uri: `https://p${String(i)}.test/` }]);
    const pdf = await pdfWith(pages);
    const started = Date.now();
    expect(await extractPdfLinks(pdf, 1)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('refuses PDFs with too many objects before parsing', async () => {
    const many = Buffer.from(
      Array.from(
        { length: PDF_LINK_OBJECTS_MAX + 5 },
        (_, i) => `${String(i + 1)} 0 obj null endobj\n`,
      ).join(''),
    );
    expect(countPdfObjects(many)).toBeGreaterThan(PDF_LINK_OBJECTS_MAX);
    expect(await extractPdfLinks(new Uint8Array(many))).toEqual([]);
    expect(countPdfObjects(await pdfWith([[{ uri: 'https://a.test/' }]]))).toBeLessThan(50);
  });
});

describe('normalizePdfLink', () => {
  it('trims, strips control characters and returns the canonical URL', () => {
    expect(normalizePdfLink(' https://ana.dev\n')).toBe('https://ana.dev/');
    expect(normalizePdfLink('https://ana.dev/\u0000x')).toBe('https://ana.dev/x');
    expect(normalizePdfLink('javascript:alert(1)')).toBeNull();
    expect(normalizePdfLink('')).toBeNull();
  });
});
