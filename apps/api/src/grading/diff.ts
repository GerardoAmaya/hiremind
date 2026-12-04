import {
  GRADE_DIFF_FILE_MAX_LINES,
  GRADE_DIFF_LINE_MAX_CHARS,
  GRADE_DIFF_MAX_FILES,
  GRADE_DIFF_MAX_LINES,
  repoFilePathSchema,
  type DiffFile,
  type DiffHunk,
  type DiffLine,
  type GradeDiff,
} from '@hiremind/shared';
import type { CompareFile } from '../challenge/github/github.gateway.js';

/** Lockfiles: fuera del alcance del review (ruido, no los escribe el candidato). */
const LOCKFILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
]);
/** Directorios y extensiones de archivos generados. */
const GENERATED_DIRS =
  /(^|\/)(dist|build|out|coverage|node_modules|\.next|\.turbo|generated|__snapshots__)\//;
const GENERATED_FILES = /\.(min\.js|min\.css|map|snap|tsbuildinfo)$/;
const BINARY_FILES =
  /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tgz|woff2?|ttf|otf|eot|mp[34]|wav|ogg|xlsx?|docx?|pptx?|jar|exe|dll|so|dylib|bin)$/i;

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

type OmitReason = GradeDiff['omitted'][number]['reason'];

export function omitReason(file: CompareFile): OmitReason | null {
  const name = file.filename.split('/').at(-1) ?? file.filename;
  if (LOCKFILES.has(name)) return 'lockfile';
  if (GENERATED_DIRS.test(file.filename) || GENERATED_FILES.test(file.filename)) return 'generated';
  if (BINARY_FILES.test(file.filename)) return 'binary';
  if (file.patch === null) return file.additions + file.deletions === 0 ? 'binary' : 'too_large';
  if (!repoFilePathSchema.safeParse(file.filename).success) return 'limit';
  return null;
}

/** Parte un `patch` unificado de GitHub en hunks con números de línea viejos y nuevos. */
export function parsePatch(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;
  for (const raw of patch.replace(/\r\n?/g, '\n').split('\n')) {
    const header = HUNK_HEADER.exec(raw);
    if (header !== null) {
      const oldStart = Number(header[1]);
      const newStart = Number(header[3]);
      current = {
        header: raw.slice(0, 300),
        oldStart,
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart,
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        lines: [],
      };
      hunks.push(current);
      oldLine = oldStart;
      newLine = newStart;
      continue;
    }
    if (current === null || raw.startsWith('\\')) continue;
    const marker = raw.charAt(0);
    const text = raw.slice(1, 1 + GRADE_DIFF_LINE_MAX_CHARS);
    let line: DiffLine;
    if (marker === '+') {
      line = { kind: 'add', oldLine: null, newLine: positive(newLine), text };
      newLine += 1;
    } else if (marker === '-') {
      line = { kind: 'del', oldLine: positive(oldLine), newLine: null, text };
      oldLine += 1;
    } else if (marker === ' ') {
      // Una línea vacía del archivo llega como " "; una cadena vacía es el salto final del patch.
      line = { kind: 'context', oldLine: positive(oldLine), newLine: positive(newLine), text };
      oldLine += 1;
      newLine += 1;
    } else {
      continue;
    }
    current.lines.push(line);
  }
  return hunks.filter((h) => h.lines.length > 0);
}

function positive(n: number): number | null {
  return n >= 1 ? n : null;
}

/**
 * Diff acotado para el review y la vista: sin lockfiles, generados ni binarios, con topes por
 * archivo, por línea y en total (GRADE_DIFF_*). Lo que sobra se marca como recortado.
 */
export function buildGradeDiff(
  files: readonly CompareFile[],
  baseSha: string,
  headSha: string,
): GradeDiff {
  const out: DiffFile[] = [];
  const omitted: GradeDiff['omitted'] = [];
  let totalLines = 0;
  let truncated = false;
  // Primero lo que el candidato escribió (añadidos y modificados), luego borrados.
  const ordered = [...files].sort(
    (a, b) => Number(a.status === 'removed') - Number(b.status === 'removed'),
  );
  for (const file of ordered) {
    const reason = omitReason(file);
    if (reason !== null) {
      omitted.push({ path: file.filename.slice(0, 300), reason });
      if (reason === 'too_large' || reason === 'limit') truncated = true;
      continue;
    }
    if (file.status === 'unchanged') continue;
    if (out.length >= GRADE_DIFF_MAX_FILES || totalLines >= GRADE_DIFF_MAX_LINES) {
      omitted.push({ path: file.filename.slice(0, 300), reason: 'limit' });
      truncated = true;
      continue;
    }
    const budget = Math.min(GRADE_DIFF_FILE_MAX_LINES, GRADE_DIFF_MAX_LINES - totalLines);
    const { hunks, cut, used } = capHunks(parsePatch(file.patch ?? ''), budget);
    totalLines += used;
    if (cut) truncated = true;
    const previous =
      file.previousFilename !== null && repoFilePathSchema.safeParse(file.previousFilename).success
        ? file.previousFilename
        : null;
    out.push({
      path: file.filename,
      previousPath: file.status === 'renamed' ? previous : null,
      status:
        file.status === 'added' || file.status === 'removed' || file.status === 'renamed'
          ? file.status
          : 'modified',
      additions: file.additions,
      deletions: file.deletions,
      hunks,
      truncated: cut,
    });
  }
  return { baseSha, headSha, files: out, omitted: omitted.slice(0, 300), truncated };
}

function capHunks(
  hunks: readonly DiffHunk[],
  budget: number,
): { hunks: DiffHunk[]; cut: boolean; used: number } {
  const out: DiffHunk[] = [];
  let used = 0;
  for (const hunk of hunks) {
    if (used >= budget) return { hunks: out, cut: true, used };
    const room = budget - used;
    if (hunk.lines.length <= room) {
      out.push(hunk);
      used += hunk.lines.length;
      continue;
    }
    out.push({ ...hunk, lines: hunk.lines.slice(0, room) });
    return { hunks: out, cut: true, used: budget };
  }
  return { hunks: out, cut: false, used };
}

/**
 * Índice de verificación: ruta -> línea nueva -> texto, solo líneas añadidas o de contexto (las
 * únicas que un comentario puede citar).
 */
export function diffLineIndex(diff: Pick<GradeDiff, 'files'>): Map<string, Map<number, string>> {
  const index = new Map<string, Map<number, string>>();
  for (const file of diff.files) {
    const lines = new Map<number, string>();
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind !== 'del' && line.newLine !== null) lines.set(line.newLine, line.text);
      }
    }
    index.set(file.path, lines);
  }
  return index;
}
