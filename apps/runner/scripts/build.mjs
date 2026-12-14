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
  // El paquete sale en ESM, pero `yaml` (hiremind.yml) se distribuye en CommonJS y hace
  // `require('process')`. Sin un `require` real, esbuild deja un sustituto que lanza
  // "Dynamic require of "process" is not supported" al arrancar y el runner muere antes de leer
  // la petición. `createRequire` se lo da.
  banner: {
    js: [
      '#!/usr/bin/env node',
      "import { createRequire as __hmCreateRequire } from 'node:module';",
      'const require = __hmCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  logLevel: 'warning',
});
