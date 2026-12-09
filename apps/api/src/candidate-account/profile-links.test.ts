import { describe, expect, it } from 'vitest';
import type { CandidateProfileExtraction } from '@hiremind/shared';
import { profileLinksFromPdf, sanitizeProposal } from './candidate-account.service.js';

const extraction = (links: string[]): CandidateProfileExtraction => ({
  name: 'Ana Aspirante',
  headline: '',
  summary: '',
  location: '',
  phone: '',
  links,
  languages: [],
  documentLanguage: 'es',
});

const pdf = (...urls: string[]) => urls.map((url) => ({ url }));

describe('profile links from the CV', () => {
  it('picks the GitHub profile (not a repo) and the LinkedIn profile from the PDF hyperlinks', () => {
    expect(
      profileLinksFromPdf(
        pdf(
          'https://github.com/ana/mi-proyecto',
          'mailto:ana@example.com',
          'https://github.com/ana',
          'https://www.linkedin.com/company/acme',
          'https://www.linkedin.com/in/ana-aspirante/',
          'https://github.com/otra',
        ),
      ),
    ).toEqual(['https://github.com/ana', 'https://www.linkedin.com/in/ana-aspirante/']);
    expect(profileLinksFromPdf(pdf('not a url', 'https://example.com'))).toEqual([]);
  });

  it('fills the links from the PDF when the model returned none', () => {
    const proposal = sanitizeProposal(
      extraction([]),
      'candidate-account-profile@2',
      pdf('https://github.com/ana', 'https://www.linkedin.com/in/ana-aspirante'),
    );
    expect(proposal.links).toEqual([
      'https://github.com/ana',
      'https://www.linkedin.com/in/ana-aspirante',
    ]);
  });

  it('keeps one link per site and still accepts a portfolio from the model', () => {
    const proposal = sanitizeProposal(
      extraction(['https://github.com/ana/', 'https://ana.dev', 'javascript:alert(1)']),
      'candidate-account-profile@2',
      pdf('https://github.com/ana'),
    );
    expect(proposal.links).toEqual(['https://github.com/ana', 'https://ana.dev']);
  });

  it('works without PDF links, as before', () => {
    expect(sanitizeProposal(extraction(['https://ana.dev']), 'p@1').links).toEqual([
      'https://ana.dev',
    ]);
  });
});
