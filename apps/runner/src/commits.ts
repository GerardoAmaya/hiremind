import { STATIC_SIGNALS_MAX_COMMITS, type StaticSignals } from '@hiremind/shared';
import { execArgs } from './process.js';
import type { Redactor } from './redact.js';
import { maskSecrets } from './secrets.js';

/**
 * Historial de commits de GRADE (`staticSignals.commits`), leído con git en el host sobre el
 * clon del workspace (antes de borrar `.git`). git no ejecuta nada del candidato: hooks, fsmonitor
 * y filtros están desactivados por entorno (gitEnv) y el `.git/config` es el nuestro.
 *
 * Los mensajes de commit son texto NO confiable: se leen por commit con argumentos fijos, se
 * recortan, se les quitan caracteres de control y secretos, y nunca se interpolan en comandos.
 * Solo se devuelven el asunto (primera línea, máx. 200) y el largo del cuerpo.
 */

export type CommitsSignal = NonNullable<StaticSignals['commits']>;
type CommitItem = CommitsSignal['items'][number];

/** Profundidad del fetch de GRADE: alcanza para contar más commits de los que se listan. */
export const COMMIT_FETCH_DEPTH = 300;
const GIT_LOG_TIMEOUT_MS = 30_000;
export const SUBJECT_MAX_CHARS = 200;
const SHA = /^[0-9a-f]{40}$/;
const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

export interface CommitsOptions {
  sha: string;
  baseSha?: string | undefined;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
  redact: Redactor;
}

/** Quita caracteres de control (incluidos los de bidi) y recorta. */
export function cleanSubject(raw: string, redact: Redactor): string {
  const first = raw.split(/\r?\n/, 1)[0] ?? '';
  const clean = first
    // eslint-disable-next-line no-control-regex -- se quitan justamente los de control
    .replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, ' ')
    .trim();
  const safe = redact(maskSecrets(clean));
  return safe.length <= SUBJECT_MAX_CHARS ? safe : `${safe.slice(0, SUBJECT_MAX_CHARS - 1)}…`;
}

/** Fecha de git a ISO con offset; si no cuadra, la de los segundos epoch en UTC; si no, null. */
export function normalizeDate(iso: string, epoch: string): string | null {
  if (ISO_OFFSET.test(iso) && !Number.isNaN(Date.parse(iso))) return iso;
  const seconds = Number(epoch);
  if (!Number.isFinite(seconds)) return null;
  const d = new Date(seconds * 1000);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Salida de `git log --numstat --format=%x00%H`: por commit, archivos y líneas. Las rutas no se
 * usan (git las entrecomilla si son raras); los binarios cuentan como archivo sin líneas.
 */
export function parseNumstat(
  out: string,
): Map<string, { additions: number; deletions: number; filesChanged: number }> {
  const stats = new Map<string, { additions: number; deletions: number; filesChanged: number }>();
  for (const chunk of out.split('\0')) {
    const lines = chunk.split('\n');
    const sha = lines[0]?.trim() ?? '';
    if (!SHA.test(sha)) continue;
    let additions = 0;
    let deletions = 0;
    let filesChanged = 0;
    for (const line of lines.slice(1)) {
      const m = /^(\d+|-)\t(\d+|-)\t/.exec(line);
      if (!m) continue;
      filesChanged++;
      additions += m[1] === '-' ? 0 : Number(m[1]);
      deletions += m[2] === '-' ? 0 : Number(m[2]);
    }
    stats.set(sha, { additions, deletions, filesChanged });
  }
  return stats;
}

export async function collectCommits(dir: string, opts: CommitsOptions): Promise<CommitsSignal> {
  const git = async (args: string[], maxOutputBytes = 1024 * 1024): Promise<string> => {
    const res = await execArgs('git', ['-C', dir, ...args], {
      timeoutMs: GIT_LOG_TIMEOUT_MS,
      env: opts.env,
      signal: opts.signal,
      maxOutputBytes,
    });
    if (res.code !== 0) throw new Error(`git_${args[0] ?? ''}_failed`);
    return res.stdout;
  };
  // Los SHA ya pasaron por el esquema (40 hex): no pueden ser opciones ni rangos raros.
  const range = opts.baseSha ? [`${opts.baseSha}..${opts.sha}`] : [opts.sha];
  const max = `--max-count=${STATIC_SIGNALS_MAX_COMMITS}`;

  const total = Number((await git(['rev-list', '--count', ...range])).trim());
  const listed = (await git(['log', max, '--format=%H%x09%aI%x09%at%x09%cI%x09%ct', ...range]))
    .split('\n')
    .map((l) => l.split('\t'))
    .filter((p) => p.length === 5 && SHA.test(p[0] ?? ''))
    .reverse();
  const stats = parseNumstat(
    await git(
      ['log', max, '--no-renames', '--numstat', '--format=%x00%H', ...range],
      8 * 1024 * 1024,
    ),
  );

  const items: CommitItem[] = [];
  for (const [sha = '', aIso = '', aEpoch = '', cIso = '', cEpoch = ''] of listed) {
    const authoredAt = normalizeDate(aIso, aEpoch);
    const committedAt = normalizeDate(cIso, cEpoch);
    if (!authoredAt || !committedAt) continue;
    // Un commit por llamada: el mensaje (no confiable) nunca se parte con separadores propios.
    const subject = await git(['log', '-1', '--format=%s', sha], 16 * 1024);
    const body = await git(['log', '-1', '--format=%b', sha], 64 * 1024);
    const s = stats.get(sha) ?? { additions: 0, deletions: 0, filesChanged: 0 };
    items.push({
      sha,
      subject: cleanSubject(subject, opts.redact),
      bodyLength: body.trim().length,
      additions: s.additions,
      deletions: s.deletions,
      filesChanged: s.filesChanged,
      authoredAt,
      committedAt,
    });
  }
  return {
    status: 'ok',
    total: Number.isInteger(total) && total >= 0 ? total : items.length,
    items,
  };
}
