import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';

/*
 * Cada acción que la API escribe en la bitácora (AuditLog) debe tener su texto legible en la
 * actividad del panel de admin, en los dos idiomas. Si falta, la fila muestra solo el código.
 */

const API_SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../api/src');
/** Literales con punto que no son acciones (nombres de archivo). */
const FILE_EXTENSIONS = new Set(['json', 'md', 'gradle', 'ts', 'js', 'xlsx', 'yml', 'yaml', 'txt']);

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'test' ? [] : listFiles(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

const labels = {
  es: es.admin.detail.activity.actions as Record<string, string>,
  en: en.admin.detail.activity.actions as Record<string, string>,
};

describe('admin activity labels', () => {
  it('both languages label the same actions', () => {
    expect(Object.keys(labels.en).sort()).toEqual(Object.keys(labels.es).sort());
  });

  it('labels every audit action literal written by the API', () => {
    // Dominios conocidos (el prefijo de las claves): así no se cuelan otros textos con punto.
    const domains = new Set(Object.keys(labels.es).map((key) => key.split('__')[0]));
    const missing = new Set<string>();
    for (const file of listFiles(API_SRC)) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/['`]([a-z_]+(?:\.[a-z_]+)+)['`]/g)) {
        const action = match[1] ?? '';
        const parts = action.split('.');
        if (!domains.has(parts[0] ?? '') || FILE_EXTENSIONS.has(parts.at(-1) ?? '')) continue;
        if (!(action.replaceAll('.', '__') in labels.es)) missing.add(action);
      }
    }
    expect([...missing].sort()).toEqual([]);
  });

  it('labels the GitHub installation actions built from the webhook (template literal)', () => {
    for (const action of ['deleted', 'suspend', 'unsuspend']) {
      expect(labels.es[`github__installation_${action}`]).toBeTruthy();
      expect(labels.en[`github__installation_${action}`]).toBeTruthy();
    }
  });
});
