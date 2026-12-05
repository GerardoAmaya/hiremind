import { describe, expect, it } from 'vitest';
import type { PublicJobDetail } from '@hiremind/shared';
import { parseInboxFilters, safeExternalLink } from '@/features/careers/applications-inbox';
import { PROCESS_STEPS } from '@/features/careers/hiring-process';
import { manifestQuery, parseManifestFilters, reconcileManifestFilters } from './filters';
import { parseHashToken } from './hash-token';
import { jobPostingData, jobPostingJsonLd } from './json-ld';
import {
  formatLocation,
  formatSalaryRange,
  logoPath,
  safeWebsite,
  shareLinks,
  websiteHost,
} from './posting';
import {
  buildSitemapIndex,
  buildUrlset,
  careersEntries,
  parseSitemapPage,
  sitemapIndexUrls,
  xmlEscape,
} from './sitemap';
import { applyForm, outcomeFor } from './upload';

const JOB = '00000000-0000-4000-8000-000000000001';

const detail = (
  overrides: Partial<PublicJobDetail['job']> = {},
  org: Partial<PublicJobDetail['organization']> = {},
): PublicJobDetail => ({
  organization: {
    name: 'Acme',
    slug: 'acme-1a2b3c',
    about: null,
    website: null,
    size: null,
    industry: null,
    logoVersion: null,
    logoWidth: null,
    logoHeight: null,
    ...org,
  },
  job: {
    id: JOB,
    title: 'Backend engineer',
    category: 'ENGINEERING',
    level: 'MID',
    language: 'es',
    stack: ['NestJS', 'Postgres'],
    postedAt: '2026-12-01T10:00:00.000Z',
    description: 'Build APIs.',
    process: 'CHALLENGE',
    workplaceType: null,
    employmentType: null,
    location: null,
    salary: null,
    responsibilities: [],
    requirements: [],
    benefits: [],
    ...overrides,
  },
  consentVersion: 'careers-2026-12',
});

describe('parseManifestFilters', () => {
  it('keeps whitelisted values and drops the rest', () => {
    expect(parseManifestFilters({ category: 'QA', level: 'SENIOR', workplace: 'REMOTE' })).toEqual({
      category: 'QA',
      level: 'SENIOR',
      workplace: 'REMOTE',
    });
    expect(
      parseManifestFilters({ category: '<script>', level: ['MID', 'JUNIOR'], workplace: 'moon' }),
    ).toEqual({
      category: null,
      level: 'MID',
      workplace: null,
    });
    expect(parseManifestFilters({})).toEqual({ category: null, level: null, workplace: null });
  });
});

describe('reconcileManifestFilters', () => {
  const jobs = [
    { category: 'ENGINEERING', workplaceType: 'REMOTE' },
    { category: 'QA', workplaceType: null },
  ] as const;

  it('drops a modality or category that no job has and flags the URL as stale', () => {
    const shared = parseManifestFilters({ workplace: 'HYBRID', level: 'MID' });
    expect(reconcileManifestFilters(shared, jobs)).toEqual({
      filters: { category: null, level: 'MID', workplace: null },
      stale: true,
    });
    const category = parseManifestFilters({ category: 'HR', workplace: 'REMOTE' });
    expect(reconcileManifestFilters(category, jobs)).toEqual({
      filters: { category: null, level: null, workplace: 'REMOTE' },
      stale: true,
    });
  });

  it('drops any modality when no job declares one (the control is hidden)', () => {
    const legacy = [{ category: 'QA', workplaceType: null }] as const;
    expect(
      reconcileManifestFilters(parseManifestFilters({ workplace: 'REMOTE' }), legacy).filters
        .workplace,
    ).toBeNull();
  });

  it('keeps filters that exist and builds the clean query', () => {
    const ok = parseManifestFilters({ category: 'ENGINEERING', workplace: 'REMOTE' });
    const result = reconcileManifestFilters(ok, jobs);
    expect(result).toEqual({ filters: ok, stale: false });
    expect(manifestQuery(result.filters)).toBe('category=ENGINEERING&workplace=REMOTE');
    expect(manifestQuery({ category: null, level: null, workplace: null })).toBe('');
  });
});

describe('parseInboxFilters', () => {
  it('accepts only a uuid job and a known inbox status', () => {
    expect(parseInboxFilters(new URLSearchParams(`jobId=${JOB}&status=NEW`))).toEqual({
      jobId: JOB,
      status: 'NEW',
    });
    // PENDING_CONFIRMATION no existe para la empresa.
    expect(
      parseInboxFilters(new URLSearchParams('jobId=../../x&status=PENDING_CONFIRMATION')),
    ).toEqual({ jobId: null, status: null });
  });
});

describe('safeExternalLink', () => {
  it('renders only http(s) links as anchors', () => {
    expect(safeExternalLink('https://github.com/ana')).toBe('https://github.com/ana');
    expect(safeExternalLink('javascript:alert(1)')).toBeNull();
    expect(safeExternalLink('data:text/html,hi')).toBeNull();
    expect(safeExternalLink('not a url')).toBeNull();
  });
});

describe('parseHashToken', () => {
  it('reads a well-formed token from the fragment', () => {
    const token = 'a'.repeat(43);
    expect(parseHashToken(`#${token}`)).toBe(token);
    expect(parseHashToken(token)).toBe(token);
  });

  it('rejects short, empty or malformed fragments', () => {
    expect(parseHashToken('')).toBeNull();
    expect(parseHashToken('#short')).toBeNull();
    expect(parseHashToken(`#${'a'.repeat(40)}<x>`)).toBeNull();
  });
});

describe('jobPostingJsonLd', () => {
  it('describes the public job with absolute URLs and no internal data', () => {
    const json = JSON.parse(
      jobPostingJsonLd(detail({ location: { country: 'SV', city: null } }), {
        SITE_URL: 'https://hiremind.test',
      }) ?? 'null',
    ) as Record<string, unknown>;
    expect(json).toMatchObject({
      '@type': 'JobPosting',
      title: 'Backend engineer',
      datePosted: '2026-12-01T10:00:00.000Z',
      url: `https://hiremind.test/careers/acme-1a2b3c/${JOB}`,
      hiringOrganization: { name: 'Acme' },
      skills: 'NestJS, Postgres',
    });
    expect(Object.keys(json)).not.toContain('process');
  });

  it('escapes markup so a description can never close the script tag', () => {
    const out =
      jobPostingJsonLd(
        detail({
          description: '</script><script>alert(1)</script> & more',
          location: { country: 'SV', city: null },
        }),
        { SITE_URL: 'https://hiremind.test' },
      ) ?? '';
    expect(out).not.toContain('<');
    expect(out).not.toContain('>');
    expect(out).not.toContain('&');
    expect((JSON.parse(out) as { description: string }).description).toBe(
      '</script><script>alert(1)</script> & more',
    );
  });
});

describe('jobPostingData (Google for Jobs shape)', () => {
  const env = { SITE_URL: 'https://hiremind.test' };

  it('maps an on-site job to jobLocation with a PostalAddress and the schema.org enums', () => {
    const json = jobPostingData(
      detail({
        workplaceType: 'ONSITE',
        employmentType: 'CONTRACT',
        location: { country: 'SV', city: 'San Salvador' },
        responsibilities: ['Design APIs'],
        requirements: ['Node.js'],
        benefits: ['Health insurance'],
      }),
      env,
    );
    expect(json).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'JobPosting',
      employmentType: 'CONTRACTOR',
      jobLocation: {
        '@type': 'Place',
        address: {
          '@type': 'PostalAddress',
          addressCountry: 'SV',
          addressLocality: 'San Salvador',
        },
      },
      responsibilities: 'Design APIs',
      qualifications: 'Node.js',
      jobBenefits: 'Health insurance',
    });
    expect(json).not.toHaveProperty('jobLocationType');
    expect(json).not.toHaveProperty('applicantLocationRequirements');
    expect(json).not.toHaveProperty('baseSalary');
    expect(json).not.toHaveProperty('validThrough');
    expect(json?.description).toContain('- Design APIs');
  });

  it('emits no JobPosting without a location (Google rejects it without jobLocation)', () => {
    // Vacante anterior a los datos de publicación: sin modalidad ni ubicación.
    expect(jobPostingData(detail(), env)).toBeNull();
    expect(jobPostingJsonLd(detail(), env)).toBeNull();
    // Remota sin país: sin applicantLocationRequirements tampoco es válida.
    expect(jobPostingData(detail({ workplaceType: 'REMOTE', location: null }), env)).toBeNull();
    // Híbrida o presencial sin país: sin jobLocation.
    for (const workplaceType of ['HYBRID', 'ONSITE'] as const) {
      expect(jobPostingData(detail({ workplaceType, location: null }), env)).toBeNull();
    }
  });

  it('uses jobLocation when only the country is known and the mode is not set', () => {
    const json = jobPostingData(detail({ location: { country: 'GT', city: null } }), env);
    expect(json).toMatchObject({
      jobLocation: { address: { '@type': 'PostalAddress', addressCountry: 'GT' } },
    });
    expect(json).not.toHaveProperty('jobLocationType');
  });

  it('maps a remote job to TELECOMMUTE with the applicant country', () => {
    const json = jobPostingData(
      detail({ workplaceType: 'REMOTE', location: { country: 'MX', city: null } }),
      env,
    );
    expect(json).toMatchObject({
      jobLocationType: 'TELECOMMUTE',
      applicantLocationRequirements: { '@type': 'Country', name: 'MX' },
    });
    expect(json).not.toHaveProperty('jobLocation');
  });

  it('adds baseSalary only when the API published it', () => {
    const json = jobPostingData(
      detail({
        location: { country: 'SV', city: null },
        salary: { min: 1800, max: 2600, currency: 'USD', period: 'MONTH' },
      }),
      env,
    );
    expect(json?.baseSalary).toEqual({
      '@type': 'MonetaryAmount',
      currency: 'USD',
      value: { '@type': 'QuantitativeValue', minValue: 1800, maxValue: 2600, unitText: 'MONTH' },
    });
  });

  it('uses the company logo and https website in hiringOrganization', () => {
    const json = jobPostingData(
      detail(
        { location: { country: 'SV', city: null } },
        {
          logoVersion: 'abcdef1234',
          logoWidth: 200,
          logoHeight: 100,
          website: 'https://acme.example.com',
        },
      ),
      env,
    );
    expect(json?.hiringOrganization).toEqual({
      '@type': 'Organization',
      name: 'Acme',
      sameAs: 'https://acme.example.com/',
      logo: 'https://hiremind.test/api/v1/careers/acme-1a2b3c/logo?v=abcdef1234',
    });
  });

  it('leaves out a logo whose ratio Google ignores (outside 0.75–2.5)', () => {
    for (const [logoWidth, logoHeight] of [
      [1000, 100],
      [100, 400],
      [null, null],
    ] as const) {
      const json = jobPostingData(
        detail(
          { location: { country: 'SV', city: null } },
          { logoVersion: 'abcdef1234', logoWidth, logoHeight },
        ),
        env,
      );
      expect(json?.hiringOrganization).not.toHaveProperty('logo');
    }
    for (const [logoWidth, logoHeight] of [
      [75, 100],
      [250, 100],
      [512, 512],
    ] as const) {
      const json = jobPostingData(
        detail(
          { location: { country: 'SV', city: null } },
          { logoVersion: 'abcdef1234', logoWidth, logoHeight },
        ),
        env,
      );
      expect(json?.hiringOrganization).toHaveProperty('logo');
    }
  });
});

describe('posting format helpers', () => {
  it('formats location and salary with Intl', () => {
    expect(formatLocation({ country: 'SV', city: 'San Salvador' }, 'es')).toBe(
      'San Salvador, El Salvador',
    );
    expect(formatLocation({ country: 'MX', city: null }, 'en')).toBe('Mexico');
    expect(formatLocation(null, 'es')).toBeNull();
    const range = formatSalaryRange(
      { min: 1800, max: 2600, currency: 'USD', period: 'MONTH' },
      'en',
    );
    expect(range).toContain('USD');
    expect(range).toContain('1,800');
    expect(range).toContain('2,600');
    expect(
      formatSalaryRange({ min: 50, max: 50, currency: 'EUR', period: 'YEAR' }, 'en'),
    ).toContain('50');
  });

  it('only builds same-origin logo paths from valid slugs and versions', () => {
    expect(logoPath('acme-1', 'abcdef1234')).toBe('/api/v1/careers/acme-1/logo?v=abcdef1234');
    expect(logoPath('acme-1', null)).toBeNull();
    expect(logoPath('acme-1', 'x"><script>')).toBeNull();
    expect(logoPath('../admin', 'abcdef1234')).toBeNull();
  });

  it('renders only https websites and shows a clean host', () => {
    expect(safeWebsite('https://www.acme.com/about')).toBe('https://www.acme.com/about');
    expect(safeWebsite('javascript:alert(1)')).toBeNull();
    expect(safeWebsite('http://acme.com')).toBeNull();
    expect(websiteHost('https://www.acme.com/about')).toBe('acme.com');
  });

  it('builds share links with encoded parameters only', () => {
    const links = shareLinks('https://hiremind.test/careers/acme/1?a=b&c=d', 'QA & Dev en Acme');
    expect(links.linkedin).toBe(
      'https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fhiremind.test%2Fcareers%2Facme%2F1%3Fa%3Db%26c%3Dd',
    );
    expect(links.whatsapp.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(links.whatsapp.slice('https://wa.me/?text='.length))).toBe(
      'QA & Dev en Acme https://hiremind.test/careers/acme/1?a=b&c=d',
    );
  });
});

describe('sitemap', () => {
  const origin = new URL('https://hiremind.test');
  const JOB2 = '00000000-0000-4000-8000-000000000002';

  it('lists each org page once and every public job with lastmod', () => {
    const entries = careersEntries(
      {
        page: 0,
        pageCount: 1,
        orgs: [{ slug: 'acme', lastModified: '2026-12-02T00:00:00.000Z' }],
        jobs: [
          { slug: 'acme', jobId: JOB, lastModified: '2026-12-01T00:00:00.000Z' },
          { slug: 'acme', jobId: JOB2, lastModified: '2026-12-02T00:00:00.000Z' },
        ],
      },
      origin,
    );
    expect(entries.map((e) => e.url)).toEqual([
      'https://hiremind.test/careers/acme',
      `https://hiremind.test/careers/acme/${JOB}`,
      `https://hiremind.test/careers/acme/${JOB2}`,
    ]);
    const xml = buildUrlset(entries);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml.match(/<url>/g)).toHaveLength(3);
    expect(xml).toContain('<lastmod>2026-12-02T00:00:00.000Z</lastmod>');
  });

  it('never lists private paths', () => {
    const xml = buildUrlset(
      careersEntries(
        {
          page: 0,
          pageCount: 1,
          orgs: [{ slug: 'acme', lastModified: '2026-12-02T00:00:00.000Z' }],
          jobs: [],
        },
        origin,
      ),
    );
    for (const path of ['/app', '/admin', '/careers/confirm', '/careers/delete', '/i/', '/r/']) {
      expect(xml).not.toContain(`hiremind.test${path}`);
    }
  });

  it('escapes XML and builds an index with one sheet per careers page', () => {
    expect(xmlEscape(`a&b<c>"d'`)).toBe('a&amp;b&lt;c&gt;&quot;d&apos;');
    const urls = sitemapIndexUrls(origin, 3);
    expect(urls).toEqual([
      'https://hiremind.test/sitemaps/pages.xml',
      'https://hiremind.test/sitemaps/careers/0.xml',
      'https://hiremind.test/sitemaps/careers/1.xml',
      'https://hiremind.test/sitemaps/careers/2.xml',
    ]);
    expect(sitemapIndexUrls(origin, 0)).toHaveLength(2);
    expect(buildSitemapIndex(urls)).toContain(
      '<sitemap><loc>https://hiremind.test/sitemaps/careers/2.xml</loc></sitemap>',
    );
  });

  it('parses only well-formed sheet names', () => {
    expect(parseSitemapPage('0.xml')).toBe(0);
    expect(parseSitemapPage('12.xml')).toBe(12);
    for (const bad of ['-1.xml', '01.xml', '1', 'a.xml', '1.xml.gz', '../1.xml', '123456.xml']) {
      expect(parseSitemapPage(bad), bad).toBeNull();
    }
  });
});

describe('upload outcome', () => {
  it('maps API responses to what the form explains', () => {
    expect(outcomeFor(202, { status: 'received' })).toEqual({ ok: true });
    expect(outcomeFor(202, { status: 'other' })).toEqual({ ok: false, reason: 'network' });
    expect(outcomeFor(400, { error: 'captcha_failed' })).toEqual({ ok: false, reason: 'captcha' });
    expect(outcomeFor(400, { error: 'validation_failed' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(outcomeFor(413, null)).toEqual({ ok: false, reason: 'too_large' });
    expect(outcomeFor(415, null)).toEqual({ ok: false, reason: 'file' });
    expect(outcomeFor(404, null)).toEqual({ ok: false, reason: 'gone' });
    expect(outcomeFor(429, null)).toEqual({ ok: false, reason: 'rate' });
    expect(outcomeFor(500, null)).toEqual({ ok: false, reason: 'network' });
  });

  it('sends only the whitelisted multipart fields, trimmed, and skips empty optionals', () => {
    const cv = new File(['%PDF-1.7'], 'cv.pdf', { type: 'application/pdf' });
    const form = applyForm({
      name: '  Ana  ',
      email: ' ana@example.com ',
      links: '   ',
      motivation: '',
      consentVersion: 'careers-2026-12',
      locale: 'es',
      cv,
    });
    expect([...form.keys()].sort()).toEqual(
      ['consent', 'consentVersion', 'cv', 'email', 'locale', 'name'].sort(),
    );
    expect(form.get('name')).toBe('Ana');
    expect(form.get('consent')).toBe('true');
  });
});

describe('hiring process', () => {
  it('explains the right steps for each evaluation mode', () => {
    expect(PROCESS_STEPS.CHALLENGE).toEqual([
      'apply',
      'behavioral',
      'challenge',
      'defense',
      'decision',
    ]);
    expect(PROCESS_STEPS.TECHNICAL_INTERVIEW).toEqual([
      'apply',
      'behavioral',
      'technical',
      'decision',
    ]);
  });
});
