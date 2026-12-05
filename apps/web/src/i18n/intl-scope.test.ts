import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CAREERS_CLIENT_NAMESPACES, EMBED_CLIENT_NAMESPACES } from './intl-scope';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else return null;
  for (const ext of ['', '.tsx', '.ts', '/index.tsx', '/index.ts']) {
    const path = base + ext;
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
  return null;
}

/**
 * Namespaces de next-intl alcanzables desde una sección (siguiendo sus imports locales). Si un
 * componente usa un namespace que no se pasa al cliente, en el navegador faltarían sus textos.
 */
function reachableNamespaces(entry: string): { namespaces: Set<string>; dynamic: string[] } {
  const seen = new Set<string>();
  const namespaces = new Set<string>();
  const dynamic: string[] = [];
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/useTranslations\(\s*([^)]*)\)/g)) {
      const arg = match[1]?.trim() ?? '';
      // Literales en posición de valor (inicio o rama de un ternario), no los de una comparación.
      const literals = [...arg.matchAll(/(?:^|[?:]\s*)['"`]([A-Za-z]+)[.'"`$]/g)].map((m) => m[1]);
      if (literals.length === 0) dynamic.push(file);
      for (const literal of literals) if (literal) namespaces.add(literal);
    }
    if (/useMessages\(/.test(source)) dynamic.push(file);
    for (const match of source.matchAll(
      /(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g,
    )) {
      const target = resolveImport(file, match[1] ?? match[2] ?? '');
      if (target) visit(target);
    }
  };
  listFiles(join(SRC, entry)).forEach(visit);
  return { namespaces, dynamic };
}

describe('scoped client messages', () => {
  it.each([
    ['app/(careers)', CAREERS_CLIENT_NAMESPACES],
    ['app/(embed)', EMBED_CLIENT_NAMESPACES],
  ])('%s passes every namespace its components use', (entry, allowed) => {
    const { namespaces, dynamic } = reachableNamespaces(entry);
    expect(dynamic).toEqual([]);
    expect([...namespaces].filter((ns) => !allowed.includes(ns))).toEqual([]);
  });
});
