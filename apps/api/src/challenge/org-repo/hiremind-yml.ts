import {
  HIREMIND_CONFIG_MAX_BYTES,
  hiremindConfigSchema,
  ORG_REPO_RUNTIMES,
  type HiremindConfig,
  type RepoValidationIssue,
} from '@hiremind/shared';
import { parseDocument } from 'yaml';

export type ConfigParseResult =
  | { ok: true; config: HiremindConfig }
  | { ok: false; issues: RepoValidationIssue[] };

const MAX_ISSUES = 20;

function invalid(message: string, path: (string | number)[] = []): ConfigParseResult {
  return { ok: false, issues: [{ code: 'invalid_config', issues: [{ path, message }] }] };
}

/**
 * Lee `hiremind.yml` de forma segura y lo valida con el esquema compartido (lista blanca).
 * - YAML 1.2 con el esquema `core`: sin tags propios (`!!js/function` y similares quedan como
 *   tag sin resolver y se rechazan), sin alias (anti "billion laughs") y sin claves repetidas.
 * - Cualquier error o advertencia del parser invalida el archivo: nunca se adivina.
 * Los mensajes vienen del parser o de Zod (texto fijo), nunca con el contenido del archivo.
 */
export function parseHiremindConfig(raw: string | null): ConfigParseResult {
  if (raw === null) return { ok: false, issues: [{ code: 'missing_config' }] };
  if (Buffer.byteLength(raw, 'utf8') > HIREMIND_CONFIG_MAX_BYTES) {
    return invalid(`The file is larger than ${String(HIREMIND_CONFIG_MAX_BYTES)} bytes`);
  }
  let value: unknown;
  try {
    const doc = parseDocument(raw, {
      version: '1.2',
      schema: 'core',
      customTags: [],
      uniqueKeys: true,
      merge: false,
      prettyErrors: false,
      strict: true,
    });
    if (doc.errors.length > 0 || doc.warnings.length > 0) {
      return invalid('The file is not valid YAML (or uses tags, anchors or duplicate keys)');
    }
    // maxAliasCount 0: cualquier alias es un error (no hay expansión de entidades).
    value = doc.toJS({ maxAliasCount: 0 });
  } catch {
    return invalid('The file is not valid YAML (or uses tags, anchors or duplicate keys)');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return invalid('The file must be a YAML mapping');
  }
  const issues: RepoValidationIssue[] = [];
  const runtime = (value as Record<string, unknown>).runtime;
  if (typeof runtime === 'string' && !(ORG_REPO_RUNTIMES as readonly string[]).includes(runtime)) {
    issues.push({ code: 'unsupported_runtime', runtime: runtime.slice(0, 50) });
  }
  const parsed = hiremindConfigSchema.safeParse(value);
  if (parsed.success && issues.length === 0) return { ok: true, config: parsed.data };
  if (!parsed.success) {
    const zodIssues = parsed.error.issues
      // El runtime no soportado ya tiene su propio código.
      .filter((i) => !(issues.length > 0 && i.path.length === 1 && i.path[0] === 'runtime'))
      .slice(0, MAX_ISSUES)
      .map((i) => ({
        path: i.path
          .slice(0, 10)
          .map((p) => (typeof p === 'number' ? p : String(p).slice(0, 100))),
        message: i.message.slice(0, 300),
      }));
    if (zodIssues.length > 0) issues.push({ code: 'invalid_config', issues: zodIssues });
  }
  return { ok: false, issues };
}
