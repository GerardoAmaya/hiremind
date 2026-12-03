#!/usr/bin/env node
// Corre el CLI empaquetado (dist/cli.js) contra el reto de muestra, como lo haría Actions:
// un servidor local hace de R2 (paquete y tests cifrados) y de API (callback firmado).
//
//   pnpm --filter @hiremind/runner build
//   node apps/runner/scripts/run-sample.mjs [reference|template] [api|fullstack]
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeBundle, encryptHiddenTests, verifyBodySignature } from '@hiremind/shared/node';

const HOME = fileURLToPath(new URL('..', import.meta.url));
const mode = process.argv[2] ?? 'reference';
const kind = process.argv[3] ?? 'api';
if (!['reference', 'template'].includes(mode) || !['api', 'fullstack'].includes(kind)) {
  console.error('usage: run-sample.mjs [reference|template] [api|fullstack]');
  process.exit(2);
}

async function readTree(root, dir = root) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await readTree(root, full)));
    else out.push({ path: path.relative(root, full), content: await readFile(full, 'utf8') });
  }
  return out;
}

const fixture = path.join(HOME, 'fixtures', `sample-${kind}`);
const key = randomBytes(32).toString('base64');
const secret = randomBytes(32).toString('hex');
const challengeId = randomUUID();
const runId = randomUUID();
const bundle = encodeBundle(
  mode === 'reference' ? await readTree(path.join(fixture, 'reference')) : [],
);
const tests = encryptHiddenTests(
  await readTree(path.join(fixture, 'hidden-tests')),
  key,
  challengeId,
);

let received = null;
const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/bundle') return res.end(bundle);
  if (req.method === 'GET' && req.url === '/tests') return res.end(tests);
  if (req.method === 'POST' && req.url === '/callback') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      received = { body, ok: verifyBodySignature(secret, body, req.headers['x-hm-signature']) };
      res.writeHead(202).end();
    });
    return;
  }
  res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const request = {
  runId,
  challengeId,
  purpose: mode === 'reference' ? 'VALIDATE_REFERENCE' : 'VALIDATE_TEMPLATE',
  template: kind.toUpperCase(),
  workspace: { kind: 'bundle', url: `${base}/bundle` },
  hiddenTestsUrl: `${base}/tests`,
  callbackUrl: `${base}/callback`,
};
const child = spawn(
  process.execPath,
  [
    path.join(HOME, 'dist', 'cli.js'),
    'run',
    '--request-b64',
    Buffer.from(JSON.stringify(request)).toString('base64url'),
  ],
  {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      HIDDEN_TESTS_KEY: key,
      RUNNER_SHARED_SECRET: secret,
      RUNNER_ALLOW_INSECURE_HTTP: '1',
    },
  },
);
const code = await new Promise((r) => child.on('close', r));
server.close();
if (!received) {
  console.error(`no callback received (exit ${code})`);
  process.exit(1);
}
const result = JSON.parse(received.body);
console.warn(`signature valid: ${received.ok}; exit ${code}; outcome ${result.outcome}`);
for (const t of result.tests) console.warn(`  ${t.status.padEnd(7)} ${t.name}`);
process.exit(code);
