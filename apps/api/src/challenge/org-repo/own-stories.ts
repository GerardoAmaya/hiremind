import { z } from 'zod';
import {
  challengeFailureDetailSchema,
  OWN_STORIES_FILE_MAX_BYTES,
  ownStoriesFromInput,
  parseOwnStoriesMarkdown,
  type ChallengeFailureDetail,
  type HiremindConfig,
  type RepoValidationIssue,
  type UserStory,
} from '@hiremind/shared';
import type { SnapshotEntry } from './tarball.js';

/**
 * Reto propio · nivel 1 (F4.6): HUs de la empresa declaradas en hiremind.yml (`stories`), en línea
 * o en un markdown del repo. Se resuelven igual al validar el repo (archivo leído por la API de
 * GitHub) y al generar (archivo del snapshot del commit fijado). Nunca se reescriben.
 */

export type OwnStoriesResult =
  { ok: true; stories: UserStory[] } | { ok: false; issue: RepoValidationIssue };

/**
 * `raw` es el contenido del markdown (null = no existe). Sin `stories` en la config devuelve null:
 * la IA escribe las HUs como siempre.
 */
export function resolveOwnStories(
  config: Pick<HiremindConfig, 'stories'>,
  raw: string | null,
): OwnStoriesResult | null {
  const stories = config.stories;
  if (stories === undefined) return null;
  if (typeof stories !== 'string') return { ok: true, stories: ownStoriesFromInput(stories) };
  if (raw === null) return { ok: false, issue: { code: 'stories_missing', path: stories } };
  const parsed = parseOwnStoriesMarkdown(raw);
  if (!parsed.ok) {
    return { ok: false, issue: { code: 'stories_invalid', path: stories, issues: parsed.issues } };
  }
  return { ok: true, stories: parsed.stories };
}

/** Markdown de historias desde el snapshot (texto UTF-8 con tope), o null si no está. */
export function storiesFileFromSnapshot(
  config: Pick<HiremindConfig, 'stories'>,
  snapshot: readonly SnapshotEntry[],
): string | null {
  if (typeof config.stories !== 'string') return null;
  const path = config.stories;
  const entry = snapshot.find((e) => e.path === path);
  if (entry === undefined || entry.content.length > OWN_STORIES_FILE_MAX_BYTES) return null;
  return entry.content.toString('utf8');
}

/**
 * Motivos de fallo del reto propio con detalle para la empresa. El detalle se guarda en
 * Challenge.lastFeedback como JSON `{ "ownIssues": [...] }` (sin columna nueva: en estos fallos no
 * hay regeneración automática que lea ese campo) y se expone validado en `failureDetail`.
 */
export const OWN_FAILURE_REASONS = [
  'own_stories_invalid',
  'stories_untestable',
  'own_tests_invalid',
] as const;
export type OwnFailureReason = (typeof OWN_FAILURE_REASONS)[number];

const storedDetailSchema = z.object({
  ownIssues: z.array(challengeFailureDetailSchema).min(1).max(20),
});

export function encodeFailureDetail(detail: readonly ChallengeFailureDetail[]): string {
  return JSON.stringify({ ownIssues: detail.slice(0, 20) });
}

/** Detalle visible solo si el reto quedó FAILED por un motivo del reto propio. */
export function decodeFailureDetail(row: {
  status: string;
  failureReason: string | null;
  lastFeedback: string | null;
}): ChallengeFailureDetail[] | undefined {
  if (row.status !== 'FAILED' || row.lastFeedback === null) return undefined;
  if (!(OWN_FAILURE_REASONS as readonly (string | null)[]).includes(row.failureReason)) {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(row.lastFeedback);
  } catch {
    return undefined;
  }
  const parsed = storedDetailSchema.safeParse(value);
  return parsed.success ? parsed.data.ownIssues : undefined;
}

/** Problemas de las HUs como detalle accionable para la empresa (por historia y línea). */
export function storiesFailureDetail(issue: RepoValidationIssue): ChallengeFailureDetail[] {
  if (issue.code === 'stories_missing') {
    return [{ storyKey: null, message: `The stories file "${issue.path}" was not found` }];
  }
  if (issue.code === 'stories_invalid') {
    return issue.issues.map((i) => ({
      storyKey: i.story,
      message: (i.line === null ? i.message : `Line ${String(i.line)}: ${i.message}`).slice(0, 500),
    }));
  }
  return [{ storyKey: null, message: 'The stories could not be read' }];
}
