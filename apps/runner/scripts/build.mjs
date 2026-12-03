// Empaqueta el CLI en un solo archivo (dist/cli.js) con sus dependencias (@hiremind/shared, zod):
// el repo del runner en GitHub no es un monorepo y no instala nada antes de ejecutarlo.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/cli.ts'],
  outfile: 'dist/cli.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  banner: { js: '#!/usr/bin/env node' },
  logLevel: 'warning',
});
