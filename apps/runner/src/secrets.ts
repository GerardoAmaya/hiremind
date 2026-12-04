import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { STATIC_SIGNALS_MAX_ITEMS, type StaticSignals } from '@hiremind/shared';

/**
 * Escaneo de secretos de GRADE: reglas fijas, sin red y en el host (solo LEE archivos del
 * workspace, nunca ejecuta nada del candidato). El resultado lleva SOLO ruta, línea y regla.
 * Los valores encontrados se devuelven aparte (`values`) para que el runner los agregue a su
 * redactor: si un mensaje de tsc, de un test o del log los repite, salen como [REDACTED].
 * Nunca se escriben en el resultado ni en el log.
 */

export type SecretsSignal = NonNullable<StaticSignals['secrets']>;

export interface SecretRule {
  id: string;
  /** Sin flag `g`: se aplica por línea. */
  pattern: RegExp;
  /** Grupo con el valor (0 = todo el match). */
  group: number;
  /** Filtro extra sobre el valor (entropía, marcadores de ejemplo). */
  accept?: (value: string) => boolean;
}

/** Entropía de Shannon en bits por carácter. */
export function shannonEntropy(value: string): number {
  if (value.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const c of counts.values()) {
    const p = c / value.length;
    h -= p * Math.log2(p);
  }
  return h;
}

const PLACEHOLDER =
  /(example|sample|dummy|changeme|change-me|placeholder|your[-_]|xxxx|\*\*\*|<|>|\$\{|process\.env|import\.meta\.env)/i;

/** Asignación genérica plausible: larga, sin pinta de ejemplo y con entropía alta. */
function plausibleSecret(value: string): boolean {
  return value.length >= 12 && !PLACEHOLDER.test(value) && shannonEntropy(value) >= 3.5;
}

/**
 * Reglas fijas (versionadas con el runner). Cambiarlas cambia qué se reporta: nueva versión del
 * runner, no configuración por petición.
 */
export const SECRET_RULES: readonly SecretRule[] = [
  {
    id: 'private-key',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/,
    group: 0,
  },
  { id: 'aws-access-key-id', pattern: /\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/, group: 1 },
  {
    id: 'aws-secret-access-key',
    pattern: /aws_?secret_?access_?key["']?\s*[:=]\s*["']?([A-Za-z0-9/+=]{40})(?![A-Za-z0-9/+=])/i,
    group: 1,
  },
  { id: 'github-token', pattern: /\b(gh[pousr]_[A-Za-z0-9]{36,255})\b/, group: 1 },
  { id: 'github-fine-grained-token', pattern: /\b(github_pat_[A-Za-z0-9_]{22,255})\b/, group: 1 },
  {
    // NOMBRE_KEY = "valor", apiSecret: 'valor', DB_PASSWORD=valor (.env), "password": "valor".
    id: 'generic-secret-assignment',
    pattern:
      /\b([A-Za-z0-9_]*(?:key|secret|password|passwd|token))\b["']?(?:\s*:\s*string)?\s*[:=]\s*["'`]?([^\s"'`,;]{12,200})/i,
    group: 2,
    accept: plausibleSecret,
  },
];

/** Carpetas que no se escanean (dependencias, artefactos y metadatos). */
const SKIPPED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.vite']);
/** Archivos generados con hashes largos que darían falsos positivos. */
const SKIPPED_FILES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']);
export const SECRET_SCAN_MAX_FILE_BYTES = 512 * 1024;
export const SECRET_SCAN_MAX_FILES = 2000;
const MAX_DEPTH = 12;
/** Ruta reportable (la misma regla que repoFilePathSchema, más conservadora). */
const SAFE_PATH = /^[A-Za-z0-9._@+-][A-Za-z0-9._@+/ -]{0,299}$/;

export interface SecretHitInternal {
  path: string;
  line: number;
  rule: string;
  value: string;
}

/** Escanea un texto. Una coincidencia por regla y línea. */
export function scanText(relPath: string, text: string): SecretHitInternal[] {
  const hits: SecretHitInternal[] = [];
  const lines = text.split(/\r?\n/);
  let inKey: { line: number } | null = null;
  const keyLines: string[] = [];
  lines.forEach((line, i) => {
    if (inKey) {
      // El cuerpo de una llave privada también es un valor a redactar (por si un mensaje lo cita).
      if (/-----END [A-Z ]*PRIVATE KEY/.test(line) || keyLines.length > 200) inKey = null;
      else if (line.trim().length >= 6) keyLines.push(line.trim());
      return;
    }
    const seen: string[] = [];
    for (const rule of SECRET_RULES) {
      const m = rule.pattern.exec(line);
      const value = m?.[rule.group];
      if (!m || value === undefined) continue;
      if (rule.accept && !rule.accept(value)) continue;
      // La regla genérica va al final: no repite un valor que ya reconoció una regla específica.
      if (seen.some((s) => s.includes(value) || value.includes(s))) continue;
      seen.push(value);
      hits.push({ path: relPath, line: i + 1, rule: rule.id, value });
      if (rule.id === 'private-key') inKey = { line: i + 1 };
    }
  });
  // Los valores del cuerpo de la llave se cuelgan del hit de la cabecera (solo para redactar).
  for (const v of keyLines) hits.push({ path: relPath, line: 0, rule: '', value: v });
  return hits;
}

async function isBinary(file: string): Promise<boolean> {
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(1024);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).includes(0);
  } finally {
    await fh.close();
  }
}

/**
 * Recorre `root` sin seguir symlinks y escanea los archivos de texto. Devuelve la señal del
 * contrato (sin valores) y los valores para el redactor.
 */
export async function scanSecrets(
  root: string,
): Promise<{ signal: SecretsSignal; values: string[] }> {
  const hits: SecretHitInternal[] = [];
  let files = 0;
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) return;
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      if (files >= SECRET_SCAN_MAX_FILES) return;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) await walk(full, depth + 1);
        continue;
      }
      if (!entry.isFile() || SKIPPED_FILES.has(entry.name)) continue;
      const info = await lstat(full);
      if (!info.isFile() || info.size > SECRET_SCAN_MAX_FILE_BYTES) continue;
      if (await isBinary(full)) continue;
      files++;
      const rel = path.relative(root, full).split(path.sep).join('/');
      const fh = await open(full, 'r');
      let text: string;
      try {
        text = await fh.readFile('utf8');
      } finally {
        await fh.close();
      }
      hits.push(...scanText(rel, text));
    }
  };
  await walk(root, 0);

  const values = [...new Set(hits.map((h) => h.value))];
  const reportable = hits.filter((h) => h.rule !== '');
  return {
    signal: {
      status: 'ok',
      total: reportable.length,
      hits: reportable
        .filter((h) => SAFE_PATH.test(h.path) && !h.path.split('/').includes('..'))
        .slice(0, STATIC_SIGNALS_MAX_ITEMS)
        .map((h) => ({ path: h.path, line: h.line, rule: h.rule })),
    },
    values,
  };
}

/** Reemplaza por [REDACTED] lo que alguna regla reconozca en un texto (p. ej. un asunto de commit). */
export function maskSecrets(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      let out = line;
      for (const rule of SECRET_RULES) {
        const m = rule.pattern.exec(out);
        const value = m?.[rule.group];
        if (!m || value === undefined) continue;
        if (rule.accept && !rule.accept(value)) continue;
        out = out.split(value).join('[REDACTED]');
      }
      return out;
    })
    .join('\n');
}
