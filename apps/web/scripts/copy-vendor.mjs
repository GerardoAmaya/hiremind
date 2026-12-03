// Copia a public/vendor los assets de librerías que se cargan por URL (worklets y modelos).
import { cpSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = join(import.meta.dirname, '..');
const headaudio = dirname(require.resolve('@met4citizen/headaudio/package.json'));
const out = join(root, 'public/vendor/headaudio');

mkdirSync(out, { recursive: true });
for (const file of ['headworklet.min.mjs', 'model-en-mixed.bin']) {
  cpSync(join(headaudio, 'dist', file), join(out, file));
}
