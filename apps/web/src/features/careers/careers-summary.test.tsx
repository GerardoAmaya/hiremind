import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import { BenefitsSection } from './benefits-section';
import { CareersProcessSection } from './careers-process-section';
import { TrustLedger } from './trust-ledger';

/**
 * Fase A2 en el servidor: beneficios, fila de salario del ledger y modo del proceso. getTranslations
 * se sustituye por un traductor real que falla ante cualquier error ICU (argumento faltante).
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
}));

// Hijos asíncronos de la sección de proceso que no cambian con el modo (tienen sus propios tests).
vi.mock('./ai-interview-explainer', () => ({ AiInterviewExplainer: () => null }));
vi.mock('./careers-faq', () => ({ CareersFaq: () => null }));

afterEach(() => {
  locale = 'es';
});

const html = async (node: Promise<React.ReactElement | null>) => {
  const element = await node;
  return element === null ? '' : renderToStaticMarkup(element);
};

describe('BenefitsSection', () => {
  it('lists each benefit with the roles it appears in (es and en)', async () => {
    const benefits = [
      { label: 'Seguro médico', count: 9 },
      { label: 'Horario flexible', count: 7 },
      { label: 'Bono anual', count: 1 },
    ];
    const markup = await html(BenefitsSection({ benefits, total: 9, folio: '03' }));
    expect(markup).toContain('id="beneficios"');
    expect(markup).toContain('Seguro médico');
    expect(markup).toContain('En las 9 vacantes');
    expect(markup).toContain('En 7 de 9 vacantes');
    expect(markup).toContain('En 1 de 9 vacantes');
    expect(markup).not.toContain('style=');
    locale = 'en';
    const english = await html(BenefitsSection({ benefits, total: 9, folio: '03' }));
    expect(english).toContain('In all 9 roles');
    expect(english).toContain('In 7 of 9 roles');
  });

  it('boxes every cell on its own: one or two benefits leave no stray rule over empty columns', async () => {
    for (const count of [1, 2]) {
      const benefits = Array.from({ length: count }, (_, index) => ({
        label: `Beneficio ${String(index)}`,
        count: 1,
      }));
      const markup = await html(BenefitsSection({ benefits, total: 3, folio: '03' }));
      const list = /<ul[^>]*class="([^"]*)"/.exec(markup)?.[1] ?? '';
      // El contenedor no dibuja bordes (la línea correría sobre columnas sin celda).
      expect(list).not.toMatch(/(^| )border/);
      const cells = [...markup.matchAll(/<li[^>]*class="([^"]*)"/g)].map((match) => match[1]);
      expect(cells).toHaveLength(count);
      for (const cell of cells) {
        expect(cell).toMatch(/(^| )border( |$)/);
        expect(cell).toContain('-mt-px');
        expect(cell).toContain('-ml-px');
      }
    }
  });

  it('renders nothing without benefits or roles (no empty heading)', async () => {
    expect(await html(BenefitsSection({ benefits: [], total: 9, folio: '03' }))).toBe('');
    expect(
      await html(BenefitsSection({ benefits: [{ label: 'x', count: 1 }], total: 0, folio: '03' })),
    ).toBe('');
  });
});

describe('TrustLedger salary row', () => {
  it('says on how many roles the salary is published, and hides the row at zero', async () => {
    const shown = await html(TrustLedger({ org: 'Acme', salaried: 4, total: 9 }));
    expect(shown).toContain('Salario');
    expect(shown).toContain('Publicado en 4 de 9 vacantes');
    const hidden = await html(TrustLedger({ org: 'Acme', salaried: 0, total: 9 }));
    expect(hidden).not.toContain('Salario');
  });

  it('compacts the ledger on short screens only when the salary row is added', async () => {
    const withSalary = await html(TrustLedger({ org: 'Acme', salaried: 4, total: 9 }));
    expect(withSalary).toContain('lg-short:sr-only');
    expect(withSalary).toContain('lg-short:py-1.5');
    // Sin salario (cuatro filas) el rótulo se ve siempre, como en A1.
    const withoutSalary = await html(TrustLedger({ org: 'Acme', salaried: 0, total: 9 }));
    expect(withoutSalary).not.toContain('lg-short:');
  });
});

describe('CareersProcessSection modes', () => {
  const tracks = (markup: string) => markup.match(/<ol /g)?.length ?? 0;

  it('shows the common track with a range while the API does not say the mode', async () => {
    const markup = await html(
      CareersProcessSection({
        org: 'Acme',
        modes: { CHALLENGE: 0, TECHNICAL_INTERVIEW: 0, unknown: 3 },
      }),
    );
    expect(markup).toContain('Ejercicio práctico o entrevista técnica');
    expect(markup).not.toContain('type="radio"');
    expect(tracks(markup)).toBe(1);
  });

  it('shows the single shared track with its exact total', async () => {
    const markup = await html(
      CareersProcessSection({
        org: 'Acme',
        modes: { CHALLENGE: 0, TECHNICAL_INTERVIEW: 4, unknown: 0 },
      }),
    );
    expect(markup).toContain('Entrevista técnica por voz');
    expect(markup).not.toContain('Ejercicio práctico o entrevista técnica');
    expect(markup).toContain('≈ 52 min en total');
    expect(markup).not.toContain('type="radio"');
  });

  it('offers a switch with counts for mixed modes, starting on the most common', async () => {
    const markup = await html(
      CareersProcessSection({
        org: 'Acme',
        modes: { CHALLENGE: 5, TECHNICAL_INTERVIEW: 4, unknown: 0 },
      }),
    );
    expect(markup).toContain('Con ejercicio práctico (5)');
    expect(markup).toContain('Con entrevista técnica (4)');
    expect(tracks(markup)).toBe(2);
    // El recorrido del reto (más común) se ve; el técnico llega oculto.
    expect(markup).toMatch(/<div data-process-mode="CHALLENGE">/);
    expect(markup).toMatch(/<div hidden="" data-process-mode="TECHNICAL_INTERVIEW">/);
    expect(markup).toContain('≈ 1 h 37 min en total');
  });
});
