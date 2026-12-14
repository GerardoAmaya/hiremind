import { describe, expect, it } from 'vitest';
import { extractPdfLinks, profileLinksFromPdf } from '../candidate-account/pdf-links.js';
import { pdfWithLinks } from '../test/pdf-fixtures.js';

describe('profile links read from a CV', () => {
  it('keeps one GitHub profile and one LinkedIn profile, never repos or unsafe schemes', async () => {
    const pdf = await pdfWithLinks([
      [
        { uri: 'https://www.linkedin.com/in/ana-ejemplo' },
        { uri: 'https://github.com/ana-ejemplo' },
        { uri: 'https://github.com/ana-ejemplo/some-repo' },
        { uri: 'javascript:alert(1)' },
        { uri: 'mailto:ana@example.test' },
      ],
    ]);
    expect(profileLinksFromPdf(await extractPdfLinks(pdf))).toEqual([
      'https://github.com/ana-ejemplo',
      'https://www.linkedin.com/in/ana-ejemplo',
    ]);
  });

  it('returns nothing for a PDF without hyperlinks or for bytes that are not a PDF', async () => {
    expect(profileLinksFromPdf(await extractPdfLinks(await pdfWithLinks([[]])))).toEqual([]);
    expect(profileLinksFromPdf(await extractPdfLinks(new Uint8Array([1, 2, 3])))).toEqual([]);
  });
});
