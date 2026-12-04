import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import es from '../../messages/es.json';

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) =>
    keys(child, prefix ? `${prefix}.${key}` : key),
  );
}

function leaves(value: unknown, prefix = ''): [string, unknown][] {
  if (typeof value !== 'object' || value === null) return [[prefix, value]];
  return Object.entries(value).flatMap(([key, child]) =>
    leaves(child, prefix ? `${prefix}.${key}` : key),
  );
}

/** Nombres de los argumentos ICU de primer nivel ({name}, {n, plural, ...}). */
function placeholders(message: string): string[] {
  const names = new Set<string>();
  let depth = 0;
  for (let i = 0; i < message.length; i++) {
    const ch = message[i];
    if (ch === '{') {
      if (depth % 2 === 0) {
        const match = /^\{\s*([A-Za-z0-9_]+)/.exec(message.slice(i));
        if (match?.[1]) names.add(match[1]);
      }
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
    }
  }
  return [...names].sort();
}

describe('messages', () => {
  it('es and en define exactly the same keys', () => {
    expect(keys(en).sort()).toEqual(keys(es).sort());
  });

  it('every message is a non-empty string', () => {
    for (const [key, value] of [...leaves(en), ...leaves(es)]) {
      expect(typeof value === 'string' && value.trim().length > 0, key).toBe(true);
    }
  });

  it('es and en use the same ICU arguments in every message', () => {
    const esMap = new Map(leaves(es));
    for (const [key, value] of leaves(en)) {
      const other = esMap.get(key);
      if (typeof value !== 'string' || typeof other !== 'string') continue;
      expect(placeholders(other), key).toEqual(placeholders(value));
    }
  });
});
