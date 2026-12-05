import { describe, expect, it } from 'vitest';
import { tinyPdf } from '../test/fake-ai.js';
import { pdfWithLinks as pdfWith } from '../test/pdf-fixtures.js';
import {
  extractPdfLinks,
  normalizePdfLink,
  PDF_LINK_PAGES_MAX,
  PDF_LINKS_MAX,
  PDF_LINK_TEXT_MAX,
} from './pdf-links.js';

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
    // Bastantes objetos para que el parseo ceda el hilo (y el tiempo máximo gane).
    const pages = Array.from({ length: 80 }, (_, i) => [{ uri: `https://p${String(i)}.test/` }]);
    const pdf = await pdfWith(pages);
    expect(await extractPdfLinks(pdf)).toHaveLength(PDF_LINK_PAGES_MAX);
    expect(await extractPdfLinks(pdf, 0)).toEqual([]);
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
