import { describe, expect, it } from 'vitest';
import type { PublicJobSummary } from '@hiremind/shared';
import { parseInboxFilters, safeExternalLink } from '@/features/careers/applications-inbox';
import { PROCESS_STEPS } from '@/features/careers/hiring-process';
import {
  activeFilterCount,
  availableFacets,
  byNewest,
  CATEGORY_ORDER,
  EMPTY_FILTERS,
  facetCounts,
  filterJobs,
  isFiltering,
  manifestQuery,
  matchesQuery,
  normalizeText,
  parseManifestFilters,
  reconcileManifestFilters,
  SEARCH_MAX,
  toggleValue,
} from './filters';
import { parseHashToken } from './hash-token';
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
const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const summary = (overrides: Partial<PublicJobSummary> = {}): PublicJobSummary => ({
  id: JOB,
  title: 'Backend engineer',
  category: 'ENGINEERING',
  level: 'MID',
  language: 'es',
  stack: ['NestJS', 'PostgreSQL'],
  excerpt: 'Build APIs.',
  postedAt: '2026-12-01T10:00:00.000Z',
  workplaceType: null,
  employmentType: null,
  location: null,
  process: null,
  salary: null,
  ...overrides,
});

describe('parseManifestFilters', () => {
  it('keeps whitelisted values (single, repeated or comma-separated) and drops the rest', () => {
    expect(parseManifestFilters({ category: 'QA', level: 'SENIOR', workplace: 'REMOTE' })).toEqual({
      q: '',
      categories: ['QA'],
      levels: ['SENIOR'],
      workplaces: ['REMOTE'],
    });
    expect(
      parseManifestFilters({
        category: 'HR,<script>,ENGINEERING',
        level: ['MID', 'JUNIOR'],
        workplace: 'moon',
        q: '  react\u0000 dev  ',
      }),
    ).toEqual({
      q: 'react dev',
      // Orden fijo de la faceta, no el de la URL.
      categories: ['ENGINEERING', 'HR'],
      levels: ['JUNIOR', 'MID'],
      workplaces: [],
    });
    expect(parseManifestFilters(new URLSearchParams('category=QA&category=PRODUCT&q=x'))).toEqual({
      q: 'x',
      categories: ['QA', 'PRODUCT'],
      levels: [],
      workplaces: [],
    });
    expect(parseManifestFilters({})).toEqual(EMPTY_FILTERS);
    expect(parseManifestFilters({ q: 'a'.repeat(500) }).q).toHaveLength(SEARCH_MAX);
  });
});

describe('reconcileManifestFilters', () => {
  const jobs = [
    summary({ category: 'ENGINEERING', workplaceType: 'REMOTE', level: 'MID' }),
    summary({ category: 'QA', workplaceType: null, level: 'SENIOR' }),
  ];

  it('drops values no job has and flags the URL as stale', () => {
    const shared = parseManifestFilters({ workplace: 'HYBRID,REMOTE', level: 'MID,JUNIOR' });
    expect(reconcileManifestFilters(shared, jobs)).toEqual({
      filters: { q: '', categories: [], levels: ['MID'], workplaces: ['REMOTE'] },
      stale: true,
    });
  });

  it('keeps filters that exist and builds the clean, stable query', () => {
    const ok = parseManifestFilters({ category: 'QA,ENGINEERING', workplace: 'REMOTE', q: 'api' });
    const result = reconcileManifestFilters(ok, jobs);
    expect(result).toEqual({ filters: ok, stale: false });
    expect(manifestQuery(result.filters)).toBe('q=api&category=ENGINEERING,QA&workplace=REMOTE');
    expect(manifestQuery(EMPTY_FILTERS)).toBe('');
  });
});

describe('job filtering', () => {
  const jobs = [
    summary({
      id: UUID(1),
      title: 'Ingeniera de datos',
      category: 'ENGINEERING',
      level: 'SENIOR',
      stack: ['Python', 'dbt'],
      workplaceType: 'REMOTE',
      location: { country: 'SV', city: 'San Salvador' },
      postedAt: '2026-11-01T00:00:00.000Z',
    }),
    summary({
      id: UUID(2),
      title: 'QA Automation',
      category: 'QA',
      level: 'MID',
      stack: ['Playwright'],
      workplaceType: 'HYBRID',
      location: { country: 'GT', city: 'Guatemala' },
      postedAt: '2026-12-01T00:00:00.000Z',
    }),
    summary({
      id: UUID(3),
      title: 'Frontend React',
      category: 'ENGINEERING',
      level: 'MID',
      stack: ['React', 'TypeScript'],
      workplaceType: 'ONSITE',
      location: { country: 'CR', city: 'San José' },
      postedAt: '2026-11-15T00:00:00.000Z',
    }),
  ];
  const label = (category: string) => (category === 'ENGINEERING' ? 'Ingeniería' : 'Calidad');

  it('matches every search word on title, stack, city or area, ignoring accents and case', () => {
    expect(matchesQuery(jobs[0]!, 'INGENIERA python')).toBe(true);
    expect(matchesQuery(jobs[2]!, 'san jose')).toBe(true);
    expect(matchesQuery(jobs[1]!, 'calidad', 'Calidad')).toBe(true);
    expect(matchesQuery(jobs[1]!, 'react')).toBe(false);
    expect(normalizeText('Ingeniería')).toBe('ingenieria');
  });

  it('searches what the card shows: country names and the localized work mode', () => {
    const labels = {
      category: () => '',
      location: (job: { location: (typeof jobs)[number]['location'] }) =>
        formatLocation(job.location, 'es') ?? '',
      workplace: (mode: string) =>
        ({ REMOTE: 'Remoto', HYBRID: 'Híbrido', ONSITE: 'Presencial' })[mode] ?? '',
    };
    // "Guatemala" también es el país de la vacante de QA; "Costa Rica" solo está como país.
    expect(
      filterJobs(jobs, { ...EMPTY_FILTERS, q: 'costa rica' }, labels).map((j) => j.id),
    ).toEqual([UUID(3)]);
    expect(
      filterJobs(jobs, { ...EMPTY_FILTERS, q: 'el salvador' }, labels).map((j) => j.id),
    ).toEqual([UUID(1)]);
    expect(filterJobs(jobs, { ...EMPTY_FILTERS, q: 'remoto' }, labels).map((j) => j.id)).toEqual([
      UUID(1),
    ]);
    expect(filterJobs(jobs, { ...EMPTY_FILTERS, q: 'hibrido' }, labels).map((j) => j.id)).toEqual([
      UUID(2),
    ]);
  });

  it('combines facets with AND across facets and OR inside one facet', () => {
    const filters = {
      ...EMPTY_FILTERS,
      categories: ['ENGINEERING'] as const,
      workplaces: ['REMOTE', 'ONSITE'] as const,
    };
    expect(filterJobs(jobs, filters, label).map((job) => job.id)).toEqual([UUID(1), UUID(3)]);
    expect(filterJobs(jobs, { ...filters, levels: ['MID'] }, label).map((job) => job.id)).toEqual([
      UUID(3),
    ]);
    expect(filterJobs(jobs, { ...EMPTY_FILTERS, q: 'ingenieria' }, label)).toHaveLength(2);
    expect(isFiltering(EMPTY_FILTERS)).toBe(false);
    expect(isFiltering({ ...EMPTY_FILTERS, q: 'x' })).toBe(true);
    expect(activeFilterCount(filters)).toBe(3);
  });

  it('counts each option with the other filters applied (cross facets)', () => {
    const filters = { ...EMPTY_FILTERS, levels: ['MID'] as const };
    const categories = facetCounts(jobs, filters, 'categories', label);
    expect(Object.fromEntries(categories)).toEqual({ QA: 1, ENGINEERING: 1 });
    // La faceta propia no se filtra a sí misma.
    expect(Object.fromEntries(facetCounts(jobs, filters, 'levels', label))).toEqual({
      SENIOR: 1,
      MID: 2,
    });
    expect(availableFacets(jobs)).toEqual({
      categories: ['ENGINEERING', 'QA'],
      levels: ['MID', 'SENIOR'],
      workplaces: ['REMOTE', 'HYBRID', 'ONSITE'],
    });
  });

  it('sorts newest first and toggles values in facet order', () => {
    expect(byNewest(jobs).map((job) => job.id)).toEqual([UUID(2), UUID(3), UUID(1)]);
    expect(toggleValue(['QA'], 'ENGINEERING', CATEGORY_ORDER)).toEqual(['ENGINEERING', 'QA']);
    expect(toggleValue(['QA', 'HR'], 'QA', CATEGORY_ORDER)).toEqual(['HR']);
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
    // Español: los montos de 4 cifras también llevan separador de miles.
    const es = formatSalaryRange({ min: 9000, max: 12500, currency: 'USD', period: 'MONTH' }, 'es');
    expect(es).toContain('9.000');
    expect(es).toContain('12.500');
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
