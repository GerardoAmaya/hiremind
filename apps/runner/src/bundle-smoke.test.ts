import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HOME = fileURLToPath(new URL('..', import.meta.url));

/**
 * El runner se publica como un solo archivo (dist/cli.js) y GitHub Actions lo ejecuta tal cual.
 * Las demás pruebas importan el código fuente, así que un paquete que no arranca no las rompe:
 * pasó en producción cuando `yaml` (CommonJS) entró al paquete ESM y todas las corridas morían
 * con "Dynamic require of "process" is not supported" antes de leer la petición.
 */
describe('published runner bundle', () => {
  it('builds and starts: prints the usage instead of crashing on load', () => {
    execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: HOME, stdio: 'pipe' });
    const run = spawnSync(process.execPath, [path.join(HOME, 'dist', 'cli.js')], {
      cwd: HOME,
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '' },
    });
    const output = `${run.stdout}${run.stderr}`;
    expect(output).not.toContain('Dynamic require');
    expect(output).toContain('usage: hiremind-runner run');
  }, 60_000);
});
