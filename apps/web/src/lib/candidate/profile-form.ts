import {
  candidateLinkSchema,
  candidateProfileInputSchema,
  CANDIDATE_LANGUAGE_MAX,
  type CandidateAccountProfile,
  type CandidateProfileInput,
  type CandidateProfileProposal,
  type Locale,
} from '@hiremind/shared';

/** Estado editable del formulario "Mi perfil" (todo texto; null se muestra como ''). */
export interface ProfileFormState {
  name: string;
  headline: string;
  location: string;
  phone: string;
  summary: string;
  links: string[];
  languages: string[];
  locale: Locale;
}

export type ProfileTextField = 'name' | 'headline' | 'location' | 'phone' | 'summary';
export type ProfileListField = 'links' | 'languages';
export type ProfileField = ProfileTextField | ProfileListField;
export type ProfileErrors = Partial<Record<ProfileField, true>>;

/** Orden de la revisión de la propuesta y del foco al primer error. */
export const PROFILE_FIELDS: readonly ProfileField[] = [
  'name',
  'headline',
  'location',
  'phone',
  'summary',
  'links',
  'languages',
];

export const isListField = (field: ProfileField): field is ProfileListField =>
  field === 'links' || field === 'languages';

export function formFromProfile(profile: CandidateAccountProfile): ProfileFormState {
  return {
    name: profile.name,
    headline: profile.headline ?? '',
    location: profile.location ?? '',
    phone: profile.phone ?? '',
    summary: profile.summary ?? '',
    links: [...profile.links],
    languages: [...profile.languages],
    locale: profile.locale,
  };
}

/**
 * Valida con el mismo esquema que la API (lista blanca). Devuelve la entrada lista para enviar o
 * los campos con error (la UI pone el texto traducido).
 */
export function validateProfileForm(
  form: ProfileFormState,
): { ok: true; input: CandidateProfileInput } | { ok: false; errors: ProfileErrors } {
  const result = candidateProfileInputSchema.safeParse({ ...form });
  if (result.success) return { ok: true, input: result.data };
  const errors: ProfileErrors = {};
  for (const issue of result.error.issues) {
    const key = issue.path[0];
    if (typeof key === 'string' && (PROFILE_FIELDS as readonly string[]).includes(key)) {
      errors[key as ProfileField] = true;
    }
  }
  return { ok: false, errors };
}

export function sameProfile(a: ProfileFormState, b: ProfileFormState): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Normaliza un enlace escrito o pegado; null si no es http(s) con dominio. */
export function normalizeLink(raw: string): string | null {
  const value = raw.trim();
  const parsed = candidateLinkSchema.safeParse(value);
  return parsed.success ? value : null;
}

// ---------- Enlaces en tres casillas ----------

export const LINK_SLOTS = ['github', 'linkedin', 'portfolio'] as const;
export type LinkSlots = Record<(typeof LINK_SLOTS)[number], string>;

function hostOf(link: string): string {
  try {
    return new URL(link.trim()).hostname.toLowerCase();
  } catch {
    return '';
  }
}

const isHost = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/**
 * Reparte la lista de enlaces del perfil en sus casillas: github.com a GitHub, linkedin.com a
 * LinkedIn y el primero de cualquier otro dominio a portafolio. Un segundo enlace del mismo tipo
 * no tiene casilla y se deja fuera (el perfil admite uno por tipo).
 */
export function splitLinkSlots(links: readonly string[]): LinkSlots {
  const slots: LinkSlots = { github: '', linkedin: '', portfolio: '' };
  for (const link of links) {
    const host = hostOf(link);
    const slot = isHost(host, 'github.com')
      ? 'github'
      : isHost(host, 'linkedin.com')
        ? 'linkedin'
        : 'portfolio';
    if (slots[slot] === '') slots[slot] = link;
  }
  return slots;
}

/** Casillas -> lista del perfil: solo las que tienen algo, en el orden GitHub, LinkedIn, portafolio. */
export function joinLinkSlots(slots: LinkSlots): string[] {
  return LINK_SLOTS.map((slot) => slots[slot].trim()).filter((link) => link !== '');
}

/** Normaliza un idioma ("Inglés (C1)"); null si está vacío o es demasiado largo. */
export function normalizeLanguage(raw: string): string | null {
  const value = raw.replace(/\s+/g, ' ').trim();
  return value.length > 0 && value.length <= CANDIDATE_LANGUAGE_MAX ? value : null;
}

// ---------- Revisión de la propuesta de la IA ----------

export type ProposalValue = string | string[];

export interface ProposalRow {
  readonly field: ProfileField;
  readonly current: ProposalValue;
  /** Lo que propuso la IA ('' / [] = no lo encontró). */
  readonly proposed: ProposalValue;
  /** ¿Hay algo que proponer distinto de lo actual? Solo esas filas se marcan por defecto. */
  readonly changed: boolean;
}

const isEmpty = (value: ProposalValue) =>
  Array.isArray(value) ? value.length === 0 : value.trim() === '';

const equal = (a: ProposalValue, b: ProposalValue) =>
  Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((item, i) => item === b[i])
    : a === b;

export function proposalRows(
  form: ProfileFormState,
  proposal: CandidateProfileProposal,
): ProposalRow[] {
  return PROFILE_FIELDS.map((field) => {
    const current: ProposalValue = isListField(field) ? [...form[field]] : form[field];
    const raw = proposal[field];
    const proposed: ProposalValue = Array.isArray(raw) ? [...raw] : (raw ?? '');
    return { field, current, proposed, changed: !isEmpty(proposed) && !equal(current, proposed) };
  });
}

/**
 * Pasa al formulario solo los campos marcados (con lo que la persona editó). No guarda nada:
 * el guardado sigue siendo un clic explícito en "Guardar perfil".
 */
export function applyProposal(
  form: ProfileFormState,
  drafts: Partial<Record<ProfileField, ProposalValue>>,
  selected: ReadonlySet<ProfileField>,
): { form: ProfileFormState; applied: number } {
  const next: ProfileFormState = {
    ...form,
    links: [...form.links],
    languages: [...form.languages],
  };
  let applied = 0;
  for (const field of PROFILE_FIELDS) {
    const value = drafts[field];
    if (!selected.has(field) || value === undefined) continue;
    if (isListField(field)) {
      if (!Array.isArray(value)) continue;
      next[field] = [...value];
    } else {
      if (Array.isArray(value)) continue;
      next[field] = value;
    }
    applied += 1;
  }
  return { form: next, applied };
}
