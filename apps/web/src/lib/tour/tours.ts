/**
 * Catálogo de recorridos guiados de la consola y del panel de la plataforma. Aquí solo va la
 * estructura (a qué elemento apunta cada paso y cuándo arranca); los textos viven en messages
 * bajo `tours.<id>.steps.<paso>.{title,body}`.
 *
 * Subir `version` vuelve a mostrar el recorrido a quien ya lo vio (la marca guardada es por versión).
 */
export const TOUR_IDS = [
  'demo',
  'dashboard',
  'settings',
  'jobs',
  'jobWizard',
  'jobDetail',
  'candidates',
  'pipeline',
  'report',
  'challenge',
  'defense',
  'github',
  'adminOverview',
  'adminOrgs',
  'adminOrgDetail',
  'adminUsers',
  'adminUserDetail',
  'adminAudit',
] as const;
export type TourId = (typeof TOUR_IDS)[number];

export interface TourStepDef {
  readonly id: string;
  /** Selector del elemento a resaltar; null = paso centrado. */
  readonly target: string | null;
  /** Ruta a la que hay que ir antes del paso (recorridos que cruzan secciones, como el demo). */
  readonly route?: string | undefined;
}

export type TourTrigger =
  /** Arranca la primera vez que se entra a la ruta. */
  | { readonly kind: 'route' }
  /** Arranca la primera vez que el elemento aparece en pantalla (secciones de una página larga). */
  | { readonly kind: 'visible'; readonly selector: string };

export interface TourDef {
  readonly id: TourId;
  readonly version: number;
  readonly match: (pathname: string) => boolean;
  readonly trigger: TourTrigger;
  readonly steps: readonly TourStepDef[];
  /** Recorridos que este ya cubre: al cerrarlo se marcan como vistos (no repetir lo mismo). */
  readonly covers?: readonly TourId[] | undefined;
}

const exact = (path: string) => (pathname: string) => pathname === path;
const detailOf = (base: string) => {
  const re = new RegExp(`^${base}/(?!new$)[^/]+$`);
  return (pathname: string) => re.test(pathname);
};
const tour = (selector: string) => `[data-tour="${selector}"]`;
const ROUTE = { kind: 'route' } as const;

const SHELL_STEPS: readonly TourStepDef[] = [
  { id: 'nav', target: tour('nav') },
  { id: 'palette', target: tour('palette') },
];

export const APP_TOURS: readonly TourDef[] = [
  {
    id: 'dashboard',
    version: 1,
    match: exact('/app'),
    trigger: ROUTE,
    steps: [
      { id: 'welcome', target: null },
      { id: 'stats', target: tour('stats') },
      { id: 'recent', target: tour('recent') },
      { id: 'quick', target: tour('quick') },
      ...SHELL_STEPS,
    ],
  },
  {
    id: 'settings',
    version: 1,
    match: exact('/app'),
    trigger: { kind: 'visible', selector: tour('settings') },
    steps: [
      { id: 'invite', target: tour('settings-invite') },
      { id: 'grading', target: tour('settings-grading') },
      { id: 'privacy', target: tour('settings-privacy') },
      { id: 'preferences', target: tour('preferences') },
    ],
  },
  {
    id: 'jobs',
    version: 1,
    match: exact('/app/jobs'),
    trigger: ROUTE,
    steps: [
      { id: 'list', target: tour('jobs-table') },
      { id: 'create', target: tour('page-actions') },
      { id: 'next', target: null },
    ],
  },
  {
    id: 'jobWizard',
    version: 1,
    match: exact('/app/jobs/new'),
    trigger: ROUTE,
    steps: [
      { id: 'steps', target: tour('wizard-steps') },
      { id: 'form', target: 'section[aria-labelledby="wizard-step-title"]' },
      { id: 'tests', target: null },
    ],
  },
  {
    id: 'jobDetail',
    version: 1,
    match: detailOf('/app/jobs'),
    trigger: ROUTE,
    steps: [
      { id: 'spec', target: '#job-spec' },
      { id: 'weights', target: '#job-weights' },
      { id: 'comparator', target: '#job-comparison' },
    ],
  },
  {
    id: 'candidates',
    version: 1,
    match: exact('/app/candidates'),
    trigger: ROUTE,
    steps: [
      { id: 'list', target: tour('candidates-table') },
      { id: 'upload', target: tour('page-actions') },
    ],
  },
  {
    id: 'pipeline',
    version: 1,
    match: exact('/app/interviews'),
    trigger: ROUTE,
    steps: [
      { id: 'lanes', target: tour('pipeline') },
      { id: 'table', target: tour('interviews-table') },
      { id: 'invite', target: tour('page-actions') },
    ],
  },
  {
    id: 'report',
    version: 1,
    match: detailOf('/app/interviews'),
    trigger: ROUTE,
    steps: [
      { id: 'sections', target: tour('interview-sections') },
      { id: 'verdict', target: '#report-title' },
      { id: 'evidence', target: '#report-justification' },
      { id: 'history', target: '#report-history' },
      { id: 'behavioral', target: '#behavioral-title' },
    ],
  },
  {
    id: 'challenge',
    version: 1,
    match: detailOf('/app/interviews'),
    trigger: { kind: 'visible', selector: '#grade-title' },
    steps: [
      { id: 'overview', target: '#grade-title' },
      { id: 'tabs', target: '#challenge-grade [role="tablist"]' },
      { id: 'hidden', target: tour('grade-terminal') },
      { id: 'review', target: '#grade-static-title' },
    ],
  },
  {
    id: 'defense',
    version: 1,
    match: detailOf('/app/interviews'),
    trigger: { kind: 'visible', selector: '#defense-title' },
    steps: [
      { id: 'overview', target: '#defense-title' },
      { id: 'timeline', target: '#defense-timeline-title' },
      { id: 'bank', target: '#defense-bank-title' },
    ],
  },
  {
    id: 'github',
    version: 1,
    match: exact('/app/settings/github'),
    trigger: ROUTE,
    steps: [
      { id: 'why', target: null },
      { id: 'steps', target: '#github-steps' },
      { id: 'privacy', target: '#github-privacy' },
      { id: 'account', target: '#github-account' },
      { id: 'repo', target: '#github-repo-title' },
    ],
  },
];

export const ADMIN_TOURS: readonly TourDef[] = [
  {
    id: 'adminOverview',
    version: 1,
    match: exact('/admin'),
    trigger: ROUTE,
    steps: [
      { id: 'totals', target: tour('admin-totals') },
      { id: 'budget', target: tour('admin-budget') },
      { id: 'chart', target: tour('admin-cost-chart') },
      { id: 'providers', target: tour('admin-providers') },
      { id: 'palette', target: tour('palette') },
    ],
  },
  {
    id: 'adminOrgs',
    version: 2,
    match: exact('/admin/orgs'),
    trigger: ROUTE,
    steps: [
      { id: 'create', target: tour('admin-org-create') },
      { id: 'filters', target: tour('admin-org-filters') },
      { id: 'table', target: tour('admin-org-table') },
      { id: 'pagination', target: tour('admin-org-pagination') },
    ],
  },
  {
    id: 'adminOrgDetail',
    version: 2,
    match: detailOf('/admin/orgs'),
    trigger: ROUTE,
    steps: [
      { id: 'usage', target: tour('admin-org-usage') },
      { id: 'models', target: tour('admin-org-models') },
      { id: 'invites', target: tour('admin-org-invites') },
      { id: 'quotas', target: tour('admin-org-quotas') },
      { id: 'suspend', target: tour('admin-org-suspend') },
    ],
  },
  {
    id: 'adminUsers',
    version: 1,
    match: exact('/admin/users'),
    trigger: ROUTE,
    steps: [
      { id: 'counts', target: tour('admin-user-counts') },
      { id: 'filters', target: tour('admin-user-filters') },
      { id: 'table', target: tour('admin-user-table') },
    ],
  },
  {
    id: 'adminUserDetail',
    version: 1,
    match: detailOf('/admin/users'),
    trigger: ROUTE,
    steps: [
      { id: 'access', target: tour('admin-user-access') },
      { id: 'orgs', target: tour('admin-user-orgs') },
      { id: 'suspend', target: tour('admin-user-suspend') },
    ],
  },
  {
    id: 'adminAudit',
    version: 1,
    match: exact('/admin/audit'),
    trigger: ROUTE,
    steps: [
      { id: 'filters', target: tour('admin-audit-filters') },
      { id: 'table', target: tour('admin-audit-table') },
    ],
  },
];

/**
 * Recorrido del demo: cruza secciones (consola -> informe de la entrevista de ejemplo -> reto ->
 * defensa -> ronda en vivo). Va primero en la lista: en una empresa demo gana al del panel.
 */
export function demoTour(sampleInterviewId: string): TourDef {
  const sample = `/app/interviews/${encodeURIComponent(sampleInterviewId)}`;
  return {
    id: 'demo',
    version: 1,
    match: (pathname) => pathname === '/app' || pathname.startsWith('/app/'),
    trigger: ROUTE,
    covers: ['dashboard', 'report', 'challenge', 'defense'],
    steps: [
      { id: 'welcome', target: tour('demo-banner') },
      { id: 'report', target: '#report-title', route: sample },
      { id: 'recording', target: '#behavioral-title', route: sample },
      { id: 'challenge', target: '#grade-title', route: sample },
      { id: 'defense', target: '#defense-title', route: sample },
      { id: 'live', target: tour('demo-live') },
    ],
  };
}

/** Recorridos que aplican a la ruta, en orden de prioridad. */
export function toursFor(tours: readonly TourDef[], pathname: string): TourDef[] {
  return tours.filter((t) => t.match(pathname));
}

/** El recorrido "de esta sección": el primero que arranca por ruta (sin contar el del demo). */
export function primaryTourFor(tours: readonly TourDef[], pathname: string): TourDef | null {
  return (
    toursFor(tours, pathname).find((t) => t.trigger.kind === 'route' && t.id !== 'demo') ?? null
  );
}
