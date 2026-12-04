import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import {
  ADMIN_TOURS,
  APP_TOURS,
  demoTour,
  primaryTourFor,
  TOUR_IDS,
  toursFor,
  type TourDef,
} from './tours';

const ALL: TourDef[] = [
  ...APP_TOURS,
  ...ADMIN_TOURS,
  demoTour('00000000-0000-4000-8000-000000000000'),
];

type Catalog = Record<
  string,
  { name?: string; steps?: Record<string, { title?: string; body?: string }> }
>;

describe('tour catalog', () => {
  it('covers every tour id exactly once', () => {
    expect(ALL.map((t) => t.id).sort()).toEqual([...TOUR_IDS].sort());
  });

  it('every step has a title and body in es and en', () => {
    for (const messages of [es.tours, en.tours] as unknown as Catalog[]) {
      for (const tour of ALL) {
        expect(messages[tour.id]?.name, tour.id).toBeTruthy();
        const ids = tour.steps.map((s) => s.id);
        expect(new Set(ids).size, `${tour.id} unique steps`).toBe(ids.length);
        expect(tour.steps.length, tour.id).toBeGreaterThanOrEqual(2);
        expect(tour.steps.length, tour.id).toBeLessThanOrEqual(6);
        for (const step of tour.steps) {
          expect(messages[tour.id]?.steps?.[step.id]?.title, `${tour.id}.${step.id}`).toBeTruthy();
          expect(messages[tour.id]?.steps?.[step.id]?.body, `${tour.id}.${step.id}`).toBeTruthy();
        }
      }
    }
  });

  it('resolves the section tour per route', () => {
    expect(primaryTourFor(APP_TOURS, '/app')?.id).toBe('dashboard');
    expect(primaryTourFor(APP_TOURS, '/app/jobs/new')?.id).toBe('jobWizard');
    expect(primaryTourFor(APP_TOURS, '/app/jobs/abc')?.id).toBe('jobDetail');
    expect(primaryTourFor(APP_TOURS, '/app/interviews/abc')?.id).toBe('report');
    expect(toursFor(APP_TOURS, '/app/interviews/abc').map((t) => t.id)).toEqual([
      'report',
      'challenge',
      'defense',
    ]);
    expect(primaryTourFor(ADMIN_TOURS, '/admin/orgs/x')?.id).toBe('adminOrgDetail');
    expect(primaryTourFor(APP_TOURS, '/app/unknown')).toBeNull();
  });

  it('the demo tour never counts as the section tour and routes to the sample interview', () => {
    const demo = demoTour('abc');
    expect(primaryTourFor([demo, ...APP_TOURS], '/app')?.id).toBe('dashboard');
    expect(demo.steps.some((s) => s.route === '/app/interviews/abc')).toBe(true);
  });
});
