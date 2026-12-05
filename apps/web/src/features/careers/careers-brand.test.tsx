import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deriveBrandTokens,
  EMPTY_CAREERS_PROFILE,
  publicOrganizationSchema,
  type BrandTokens,
  type PublicJobDetail,
  type PublicOrganization,
} from '@hiremind/shared';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import { brandCss } from '@/lib/careers/brand-style';
import { BenefitsSection } from './benefits-section';
import { BrandStyle } from './brand-style';
import { CompanySection } from './company-section';
import { PostingSections } from './job-posting-details';
import { SpecStrip } from './spec-strip';
import { TrustLedger, TrustPills } from './trust-ledger';
import { deriveCareersStats } from '@/lib/careers/stats';

/**
 * Fase B en el servidor: el <style nonce> del color de marca (y que nunca se arme con un valor sin
 * validar) y cada dato nuevo en su sección, con su estado vacío. getTranslations usa un traductor
 * real que falla ante cualquier error ICU.
 */

const MESSAGES = { es, en } as const;
let locale: keyof typeof MESSAGES = 'es';

vi.mock('next-intl/server', () => ({
  getTranslations: (namespace: string) =>
    Promise.resolve(
      createTranslator({
        locale,
        messages: MESSAGES[locale],
        namespace: namespace as 'careers',
        onError: (error) => {
          throw error;
        },
      }),
    ),
  getLocale: () => Promise.resolve(locale),
  getFormatter: () =>
    Promise.resolve({
      list: (items: readonly string[], options?: Intl.ListFormatOptions) =>
        new Intl.ListFormat(locale, options).format(items),
      dateTime: (date: Date, options?: Intl.DateTimeFormatOptions) =>
        new Intl.DateTimeFormat(locale, options).format(date),
    }),
}));

afterEach(() => {
  locale = 'es';
});

const html = async (node: Promise<React.ReactElement | null>) => {
  const element = await node;
  return element === null ? '' : renderToStaticMarkup(element);
};

const org = (patch: Partial<PublicOrganization> = {}): PublicOrganization => ({
  ...publicOrganizationSchema.parse({ name: 'Acme', slug: 'acme', ...EMPTY_CAREERS_PROFILE }),
  ...patch,
});

describe('BrandStyle / brandCss', () => {
  const tokens = deriveBrandTokens('#0057ff') as BrandTokens;

  it('renders one nonce-carrying <style> with the theme selectors of tokens.css', () => {
    const markup = renderToStaticMarkup(<BrandStyle tokens={tokens} nonce="abc123" />);
    expect(markup.startsWith('<style nonce="abc123"')).toBe(true);
    expect(markup).toContain(`html [data-careers-brand]{--hm-brand:${tokens.dark.brand};`);
    expect(markup).toContain(
      `[data-theme='light'] [data-careers-brand]{--hm-brand:${tokens.light.brand};`,
    );
    expect(markup).toContain(
      "@media (prefers-color-scheme: light){[data-theme='system'] [data-careers-brand]",
    );
    expect(markup).toContain('@media print{[data-theme] [data-careers-brand]');
    // Hover sólido derivado (nunca alfa sobre el fondo, que bajaba el texto de AA).
    expect(markup).toContain(`--hm-brand-hover:${tokens.dark.brandHover}`);
    expect(markup).not.toContain('style=');
  });

  it('renders nothing without a brand (amber stays)', () => {
    expect(renderToStaticMarkup(<BrandStyle tokens={null} nonce="abc" />)).toBe('');
  });

  it('a malicious value anywhere means no CSS and no <style> at all', () => {
    const evil = '#000;}body{display:none';
    for (const bad of [
      { ...tokens, dark: { ...tokens.dark, brand: evil } },
      { ...tokens, light: { ...tokens.light, onBrand: evil } },
      { ...tokens, dark: { ...tokens.dark, brandHover: evil } },
      { ...tokens, dark: { ...tokens.dark, brandText: '#FFB224' } },
    ]) {
      expect(brandCss(bad)).toBeNull();
      expect(renderToStaticMarkup(<BrandStyle tokens={bad} nonce="abc" />)).toBe('');
    }
    // Una forma rota (sin tema) tampoco arma nada.
    expect(brandCss({ dark: tokens.dark } as unknown as BrandTokens)).toBeNull();
  });
});

describe('TrustLedger response row', () => {
  it('shows the company commitment when set, the email fallback otherwise (es and en)', async () => {
    const sla = await html(TrustLedger({ org: 'Acme', responseSlaDays: 5 }));
    expect(sla).toContain('Acme responde en ≤ 5 días hábiles');
    expect(sla).not.toContain('Te avisamos por correo');
    const one = await html(TrustLedger({ org: 'Acme', responseSlaDays: 1 }));
    expect(one).toContain('≤ 1 día hábil');
    const fallback = await html(TrustLedger({ org: 'Acme' }));
    expect(fallback).toContain('Te avisamos por correo en cada paso');
    locale = 'en';
    expect(await html(TrustLedger({ org: 'Acme', responseSlaDays: 3 }))).toContain(
      'Acme replies within 3 business days',
    );
  });

  it('mobile pills add the commitment only when it exists', async () => {
    expect(await html(TrustPills({ responseSlaDays: 2 }))).toContain('Respuesta en ≤ 2 días');
    expect(await html(TrustPills({}))).not.toContain('Respuesta en');
  });
});

describe('SpecStrip company cells', () => {
  const stats = deriveCareersStats([]);

  it('shows founded year and HQ when set, even with no roles', async () => {
    const markup = await html(
      SpecStrip({
        stats,
        capped: false,
        organization: { foundedYear: 2015, headquarters: { city: 'San Salvador', country: 'SV' } },
      }),
    );
    expect(markup).toContain('Fundada');
    expect(markup).toContain('2015');
    expect(markup).toContain('San Salvador');
    expect(markup).toContain('title="El Salvador"');
  });

  it('renders nothing with no roles and no company facts', async () => {
    expect(
      await html(
        SpecStrip({
          stats,
          capped: false,
          organization: { foundedYear: null, headquarters: null },
        }),
      ),
    ).toBe('');
  });
});

describe('CompanySection with phase B data', () => {
  it('values, founded, HQ and social links; no about still gets the article', async () => {
    const markup = await html(
      CompanySection({
        organization: org({
          values: [
            { title: 'Claridad', text: 'Decimos lo que pensamos.' },
            { title: 'Oficio', text: '' },
          ],
          foundedYear: 2015,
          headquarters: { city: 'San Salvador', country: 'SV' },
          socialLinks: {
            github: 'https://github.com/acme',
            linkedin: 'https://evil.example/linkedin',
          },
        }),
        jobs: [],
        stats: deriveCareersStats([]),
      }),
    );
    expect(markup).toContain('Sobre Acme');
    expect(markup).toContain('Cómo trabajamos');
    expect(markup).toContain('01');
    expect(markup).toContain('Claridad');
    expect(markup).toContain('Decimos lo que pensamos.');
    expect(markup).toContain('San Salvador, El Salvador');
    expect(markup).toContain('href="https://github.com/acme"');
    expect(markup).toContain('rel="noopener noreferrer nofollow"');
    // Un enlace que no pasa la lista blanca nunca llega a un href.
    expect(markup).not.toContain('evil.example');
    expect(markup).not.toContain('style=');
  });

  it('without about or values keeps the "where and how" layout and no empty headings', async () => {
    const markup = await html(
      CompanySection({ organization: org(), jobs: [], stats: deriveCareersStats([]) }),
    );
    expect(markup).toContain('Dónde y cómo trabajamos');
    expect(markup).not.toContain('Cómo trabajamos<');
    expect(markup).not.toContain('Redes de Acme');
  });
});

describe('BenefitsSection with company-wide perks', () => {
  it('lists perks first, tagged, then role benefits that do not repeat one', async () => {
    const markup = await html(
      BenefitsSection({
        benefits: [
          { label: 'seguro médico', count: 4 },
          { label: 'Bono anual', count: 2 },
        ],
        perks: ['Seguro médico'],
        total: 4,
        folio: '03',
      }),
    );
    expect(markup).toContain('Toda la empresa');
    expect(markup.indexOf('Seguro médico')).toBeLessThan(markup.indexOf('Bono anual'));
    expect(markup.match(/eguro médico/gi)).toHaveLength(1);
    expect(markup).toContain('En 2 de 4 vacantes');
  });

  it('renders with perks alone (no roles)', async () => {
    const markup = await html(
      BenefitsSection({ benefits: [], perks: ['Remoto'], total: 0, folio: '03' }),
    );
    expect(markup).toContain('Remoto');
    expect(markup).toContain('Lo que la empresa ofrece a todo su equipo.');
  });
});

describe('PostingSections with company-wide perks', () => {
  const job = {
    responsibilities: [],
    requirements: [],
    benefits: ['SEGURO MÉDICO', 'Laptop'],
  } as unknown as PublicJobDetail['job'];

  it('puts company perks above the role benefits without repeating them', async () => {
    const markup = renderToStaticMarkup(
      (await PostingSections({ job, perks: ['Seguro médico'] })) as React.ReactElement,
    );
    expect(markup).toContain('Toda la empresa');
    expect(markup.indexOf('Seguro médico')).toBeLessThan(markup.indexOf('Laptop'));
    expect(markup).not.toContain('SEGURO MÉDICO');
  });

  it('without perks behaves as before', async () => {
    const markup = renderToStaticMarkup((await PostingSections({ job })) as React.ReactElement);
    expect(markup).not.toContain('Toda la empresa');
    expect(markup).toContain('SEGURO MÉDICO');
  });
});
