import type { PublicJobSummary } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { pickMoreRoles } from '@/features/careers/more-roles';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import { formatShortLocation } from './posting';
import {
  formatMinutes,
  PROCESS_MINUTES,
  PROCESS_STEPS,
  processMinutes,
  processMinutesRange,
} from './process';
import { socialItems } from './social';
import { aboutRest, firstSentence, pickStatement, splitJobDeck } from './statement';
import {
  deriveCareersStats,
  hasBenefitsSection,
  hiringPlaces,
  mergeBenefits,
  roleOnlyBenefits,
  newRoleIds,
  processView,
  workplaceSplit,
} from './stats';

const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const job = (n: number, overrides: Partial<PublicJobSummary> = {}): PublicJobSummary => ({
  id: UUID(n),
  title: `Role ${String(n)}`,
  category: 'ENGINEERING',
  level: 'MID',
  language: 'es',
  stack: [],
  excerpt: '',
  postedAt: `2026-11-${String(10 + n).padStart(2, '0')}T12:00:00.000Z`,
  workplaceType: 'REMOTE',
  employmentType: 'FULL_TIME',
  location: { country: 'SV', city: 'San Salvador' },
  process: null,
  salary: null,
  ...overrides,
});

describe('deriveCareersStats', () => {
  it('returns honest zeros for a company without roles', () => {
    expect(deriveCareersStats([])).toEqual({
      total: 0,
      categories: [],
      locations: 0,
      flexible: null,
      languages: [],
      newestPostedAt: null,
      sameDay: false,
      salaried: 0,
      modes: { CHALLENGE: 0, TECHNICAL_INTERVIEW: 0, unknown: 0 },
    });
  });

  it('counts roles with a published salary and roles per process mode', () => {
    const salary = { min: 1000, max: 2000, currency: 'USD', period: 'MONTH' } as const;
    const stats = deriveCareersStats([
      job(1, { process: 'CHALLENGE', salary }),
      job(2, { process: 'TECHNICAL_INTERVIEW' }),
      job(3, { process: 'CHALLENGE', salary }),
      job(4),
    ]);
    expect(stats.salaried).toBe(2);
    expect(stats.modes).toEqual({ CHALLENGE: 2, TECHNICAL_INTERVIEW: 1, unknown: 1 });
  });

  it('handles a single role (one day is not "all on the same day")', () => {
    const stats = deriveCareersStats([job(1)]);
    expect(stats.total).toBe(1);
    expect(stats.locations).toBe(1);
    expect(stats.flexible).toBe(1);
    expect(stats.sameDay).toBe(false);
    expect(stats.newestPostedAt).toBe(job(1).postedAt);
  });

  it('counts distinct places, flexible modes and languages in a stable order', () => {
    const stats = deriveCareersStats([
      job(1, { language: 'en', category: 'QA' }),
      job(2, { location: { country: 'SV', city: 'san salvador ' } }),
      job(3, { location: { country: 'GT', city: null }, workplaceType: 'ONSITE' }),
      job(4, { location: null, workplaceType: 'HYBRID', category: 'PRODUCT' }),
    ]);
    // La misma ciudad con otra capitalización o espacios cuenta una vez; sin ubicación no cuenta.
    expect(stats.locations).toBe(2);
    expect(stats.flexible).toBe(3);
    expect(stats.languages).toEqual(['es', 'en']);
    expect(stats.categories).toEqual(['ENGINEERING', 'QA', 'PRODUCT']);
    expect(stats.newestPostedAt).toBe(job(4).postedAt);
  });

  it('says "no data" for work mode when no role states it, and detects same-day batches', () => {
    const stats = deriveCareersStats([
      job(1, { workplaceType: null, location: null, postedAt: '2026-12-01T08:00:00.000Z' }),
      job(2, { workplaceType: null, location: null, postedAt: '2026-12-01T20:00:00.000Z' }),
    ]);
    expect(stats.flexible).toBeNull();
    expect(stats.locations).toBe(0);
    expect(stats.sameDay).toBe(true);
  });
});

describe('processView', () => {
  it('shows the common track without roles or while the API does not say the mode', () => {
    expect(processView({ CHALLENGE: 0, TECHNICAL_INTERVIEW: 0, unknown: 0 })).toEqual({
      kind: 'common',
    });
    expect(processView({ CHALLENGE: 3, TECHNICAL_INTERVIEW: 0, unknown: 1 })).toEqual({
      kind: 'common',
    });
  });

  it('shows one track when every role shares its mode', () => {
    expect(processView({ CHALLENGE: 4, TECHNICAL_INTERVIEW: 0, unknown: 0 })).toEqual({
      kind: 'single',
      mode: 'CHALLENGE',
    });
    expect(processView({ CHALLENGE: 0, TECHNICAL_INTERVIEW: 2, unknown: 0 })).toEqual({
      kind: 'single',
      mode: 'TECHNICAL_INTERVIEW',
    });
  });

  it('offers a switch for mixed modes, starting on the most common (ties: exercise)', () => {
    expect(processView({ CHALLENGE: 5, TECHNICAL_INTERVIEW: 4, unknown: 0 })).toEqual({
      kind: 'mixed',
      initial: 'CHALLENGE',
    });
    expect(processView({ CHALLENGE: 1, TECHNICAL_INTERVIEW: 4, unknown: 0 })).toEqual({
      kind: 'mixed',
      initial: 'TECHNICAL_INTERVIEW',
    });
    expect(processView({ CHALLENGE: 2, TECHNICAL_INTERVIEW: 2, unknown: 0 }).kind).toBe('mixed');
  });
});

describe('hasBenefitsSection', () => {
  it('needs at least one summarized benefit and one role', () => {
    const benefit = { label: 'Seguro médico', count: 1 };
    expect(hasBenefitsSection({ benefitsSummary: [benefit], jobs: [job(1)] })).toBe(true);
    expect(hasBenefitsSection({ benefitsSummary: [], jobs: [job(1)] })).toBe(false);
    expect(hasBenefitsSection({ benefitsSummary: [benefit], jobs: [] })).toBe(false);
  });

  it('company-wide perks (phase B) are enough, even with no roles', () => {
    expect(
      hasBenefitsSection({ benefitsSummary: [], jobs: [], organization: { perks: ['Remoto'] } }),
    ).toBe(true);
    expect(
      hasBenefitsSection({ benefitsSummary: [], jobs: [job(1)], organization: { perks: [] } }),
    ).toBe(false);
  });
});

describe('mergeBenefits / roleOnlyBenefits', () => {
  it('lists company perks first and drops role benefits that repeat one', () => {
    expect(
      mergeBenefits(
        ['Seguro médico', 'Horario flexible'],
        [
          { label: ' seguro  médico ', count: 4 },
          { label: 'Bono anual', count: 2 },
        ],
      ),
    ).toEqual([
      { kind: 'company', label: 'Seguro médico' },
      { kind: 'company', label: 'Horario flexible' },
      { kind: 'roles', label: 'Bono anual', count: 2 },
    ]);
    expect(mergeBenefits([], [])).toEqual([]);
  });

  it('a job page keeps only its own benefits under the company-wide ones', () => {
    expect(roleOnlyBenefits(['Seguro médico'], ['SEGURO MÉDICO', 'Laptop'])).toEqual(['Laptop']);
  });
});

describe('newRoleIds', () => {
  const now = Date.parse('2026-12-05T00:00:00.000Z');

  it('tags roles younger than seven days only when they stand out', () => {
    const fresh = job(1, { postedAt: '2026-12-03T00:00:00.000Z' });
    const old = job(2, { postedAt: '2026-11-01T00:00:00.000Z' });
    expect([...newRoleIds([fresh, old], now)]).toEqual([fresh.id]);
  });

  it('tags nothing when every role is new (the label would say nothing)', () => {
    const a = job(1, { postedAt: '2026-12-03T00:00:00.000Z' });
    const b = job(2, { postedAt: '2026-12-04T00:00:00.000Z' });
    expect(newRoleIds([a, b], now).size).toBe(0);
    expect(newRoleIds([], now).size).toBe(0);
  });
});

describe('hiringPlaces and workplaceSplit', () => {
  it('lists places by count, then alphabetically, and modes in canonical order', () => {
    const jobs = [
      job(1),
      job(2),
      job(3, { location: { country: 'GT', city: 'Antigua' }, workplaceType: 'ONSITE' }),
      job(4, { location: null, workplaceType: null }),
    ];
    expect(hiringPlaces(jobs, 'es')).toEqual([
      { label: 'San Salvador, SV', count: 2 },
      { label: 'Antigua, GT', count: 1 },
    ]);
    expect(workplaceSplit(jobs)).toEqual([
      { mode: 'REMOTE', count: 2 },
      { mode: 'ONSITE', count: 1 },
    ]);
    expect(workplaceSplit([job(1, { workplaceType: null })])).toEqual([]);
  });

  it('groups places with the same key as the figures strip (case and spaces ignored)', () => {
    const jobs = [
      job(1, { location: { country: 'SV', city: 'San Salvador' } }),
      job(2, { location: { country: 'SV', city: 'san salvador ' } }),
      job(3, { location: { country: 'GT', city: '  ' } }),
    ];
    const places = hiringPlaces(jobs, 'es');
    expect(places).toEqual([
      { label: 'San Salvador, SV', count: 2 },
      { label: 'Guatemala', count: 1 },
    ]);
    expect(deriveCareersStats(jobs).locations).toBe(places.length);
  });

  it('shortens locations to "City, CC" or the country name', () => {
    expect(formatShortLocation({ country: 'SV', city: 'Santa Tecla' }, 'es')).toBe(
      'Santa Tecla, SV',
    );
    expect(formatShortLocation({ country: 'SV', city: null }, 'en')).toBe('El Salvador');
    expect(formatShortLocation(null, 'es')).toBeNull();
  });
});

describe('statement', () => {
  const base = {
    areas: [] as string[],
    areasSentence: (list: string) => `We hire for ${list}.`,
    joinList: (items: readonly string[]) => items.join(', '),
    moreAreas: (count: number) => `${String(count)} more`,
  };

  it('prefers the tagline, then the first sentence of the about text', () => {
    expect(pickStatement({ ...base, tagline: ' Payments for everyone ', about: 'x' })).toEqual({
      source: 'tagline',
      text: 'Payments for everyone',
    });
    const about = 'Acme S.A. de C.V. builds payment rails for shops. We are 40 people.';
    const statement = pickStatement({ ...base, about });
    // Las abreviaturas cortas no cortan la oración.
    expect(statement).toEqual({
      source: 'about',
      text: 'Acme S.A. de C.V. builds payment rails for shops.',
    });
    expect(aboutRest(about, statement)).toBe('We are 40 people.');
  });

  it('derives a sentence from the areas, naming three and summarising the rest', () => {
    expect(pickStatement({ ...base, about: null, areas: ['Eng', 'QA'] }).text).toBe(
      'We hire for Eng, QA.',
    );
    expect(
      pickStatement({ ...base, about: '  ', areas: ['Eng', 'QA', 'Product', 'HR', 'Audit'] }).text,
    ).toBe('We hire for Eng, QA, Product, 2 more.');
    expect(pickStatement({ ...base, about: null })).toEqual({ source: 'none', text: '' });
  });

  it('cuts long text at a word boundary with an ellipsis', () => {
    const long = `${'word '.repeat(60)}end`;
    const cut = firstSentence(long, 40);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(41);
    expect(firstSentence('')).toBe('');
    // La frase cortada no es prefijo del texto: el "sobre nosotros" se muestra completo.
    expect(aboutRest(long, { source: 'about', text: cut })).toBe(long);
    expect(aboutRest(null, { source: 'none', text: '' })).toBe('');
  });
});

describe('process minutes', () => {
  /** Minutos que dice el texto visible ("1 h · code", "20 min · voz"). */
  const minutesIn = (meta: string) => {
    const hours = /(\d+)\s*h\b/.exec(meta);
    const minutes = /(\d+)\s*min/.exec(meta);
    return (hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0);
  };

  it('matches the durations the messages show in both languages', () => {
    for (const messages of [en, es]) {
      const steps = messages.careers.process.steps;
      for (const key of [
        'apply',
        'applyAccount',
        'behavioral',
        'challenge',
        'defense',
        'technical',
      ] as const) {
        expect(minutesIn(steps[key].meta)).toBe(PROCESS_MINUTES[key]);
      }
      // El paso común dice el rango del tercer paso de cada modo: la entrevista técnica o el
      // ejercicio más su defensa (así la pista suma lo mismo que el total de abajo).
      const low = PROCESS_MINUTES.technical;
      const high = PROCESS_MINUTES.challenge + PROCESS_MINUTES.defense;
      expect(steps.either.meta).toBe(`${String(low)}–${String(high)} min`);
      const track = PROCESS_MINUTES.apply + PROCESS_MINUTES.behavioral;
      expect({ min: track + low, max: track + high }).toEqual(processMinutesRange());
    }
  });

  it('adds up each mode and formats short units', () => {
    expect(processMinutes('CHALLENGE')).toBe(97);
    expect(processMinutes('TECHNICAL_INTERVIEW')).toBe(52);
    expect(processMinutesRange()).toEqual({ min: 52, max: 97 });
    expect(PROCESS_STEPS.CHALLENGE.at(-1)).toBe('decision');
    expect(formatMinutes(52)).toBe('52 min');
    expect(formatMinutes(60)).toBe('1 h');
    expect(formatMinutes(97)).toBe('1 h 37 min');
  });
});

describe('pickMoreRoles', () => {
  it('suggests the same area first, then the newest, never the current role', () => {
    const current = job(1, { category: 'QA' });
    const jobs = [
      current,
      job(2),
      job(3, { category: 'QA' }),
      job(4),
      job(5, { category: 'QA' }),
      job(6),
    ];
    expect(pickMoreRoles(jobs, current).map((item) => item.id)).toEqual([
      UUID(5),
      UUID(3),
      UUID(6),
    ]);
    expect(pickMoreRoles([current], current)).toEqual([]);
  });
});

describe('splitJobDeck', () => {
  it('drops the deck when the description is a single sentence (never the same text twice)', () => {
    const description = 'Buscamos una persona que diseñe APIs REST con NestJS y PostgreSQL.';
    expect(splitJobDeck(description)).toEqual({ deck: '', paragraphs: [description] });
  });

  it('takes the first sentence as deck and removes it from the first paragraph', () => {
    const description =
      'Buscamos una persona que diseñe APIs REST con NestJS. Trabajarás con el equipo\nde producto.\n\nOfrecemos horario flexible.';
    expect(splitJobDeck(description)).toEqual({
      deck: 'Buscamos una persona que diseñe APIs REST con NestJS.',
      paragraphs: ['Trabajarás con el equipo\nde producto.', 'Ofrecemos horario flexible.'],
    });
  });

  it('drops a first paragraph that was only the deck', () => {
    const description = 'Buscamos una persona para el equipo de datos.\n\nTrabajarás en remoto.';
    expect(splitJobDeck(description)).toEqual({
      deck: 'Buscamos una persona para el equipo de datos.',
      paragraphs: ['Trabajarás en remoto.'],
    });
  });

  it('does not show a truncated deck', () => {
    const long = `${'palabra '.repeat(60)}final.`;
    expect(splitJobDeck(`${long} Otra oración.`).deck).toBe('');
  });
});

describe('socialItems', () => {
  it('keeps the fixed order and drops anything that fails the allowlist again', () => {
    const items = socialItems(
      {
        instagram: 'https://www.instagram.com/acme',
        github: 'https://github.com/acme',
        linkedin: 'https://linkedin.com.evil.example/acme',
        x: 'javascript:alert(1)',
      },
      (network) => network.toUpperCase(),
    );
    expect(items).toEqual([
      { network: 'github', href: 'https://github.com/acme', label: 'GITHUB' },
      { network: 'instagram', href: 'https://www.instagram.com/acme', label: 'INSTAGRAM' },
    ]);
  });
});
