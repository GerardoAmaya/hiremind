#!/usr/bin/env node
/**
 * Doble del runner para el stack E2E (RUNNER_MODE=local, RUNNER_LOCAL_COMMAND apunta aquí).
 *
 * Mismo contrato que `apps/runner/dist/cli.js run`: lee la solicitud por stdin, descifra los tests
 * ocultos con HIDDEN_TESTS_KEY (AAD = id del reto) y devuelve el resultado por el callback firmado
 * con RUNNER_SHARED_SECRET. No ejecuta código: simula lo que el sandbox real comprueba al validar
 * (la solución de referencia pasa todo, la plantilla vacía no pasa ningún test de HU). Así el E2E
 * recorre generar → validar → publicar sin Docker, sin red y sin gastar minutos de Actions.
 *
 * Solo para pruebas locales y CI: nunca se configura en producción (allí RUNNER_MODE=github).
 */
import {
  runnerRequestSchema,
  runnerResultSchema,
  HIDDEN_TEST_NAME_PATTERN,
} from '@hiremind/shared';
import { decryptHiddenTests, signBody } from '@hiremind/shared/node';

const TEST_CALL_WITH_NAME = /(?<![.\w$])(?:it|test)\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g;

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function testNames(files) {
  const names = [];
  for (const file of files) {
    for (const match of file.content.matchAll(TEST_CALL_WITH_NAME)) {
      const name = (match[2] ?? '').replace(/\\(.)/g, '$1');
      const parts = HIDDEN_TEST_NAME_PATTERN.exec(name);
      names.push({
        storyKey: parts ? `HU-${parts[1]}` : null,
        criterionKey: parts ? `AC-${parts[2]}` : null,
        name,
      });
    }
  }
  return names;
}

async function main() {
  const request = runnerRequestSchema.parse(JSON.parse(await readStdin()));
  const key = process.env.HIDDEN_TESTS_KEY;
  const secret = process.env.RUNNER_SHARED_SECRET;
  if (!key || !secret) throw new Error('runner secrets missing');

  let result;
  if (request.purpose === 'VALIDATE_REFERENCE' || request.purpose === 'VALIDATE_TEMPLATE') {
    const blob = await (await fetch(request.hiddenTestsUrl, { redirect: 'error' })).text();
    const names = testNames(decryptHiddenTests(blob, key, request.challengeId));
    const reference = request.purpose === 'VALIDATE_REFERENCE';
    result = {
      runId: request.runId,
      outcome: 'completed',
      tests: names.map((n) => ({
        ...n,
        status: reference || n.storyKey === null ? 'passed' : 'failed',
        durationMs: 5,
      })),
      durationMs: 1500,
      logTail: `e2e fake runner: ${request.purpose}`,
    };
  } else {
    // Calificación y QA quedan fuera del E2E: se reporta un error controlado del sandbox.
    result = {
      runId: request.runId,
      outcome: 'error',
      errorCode: 'internal',
      tests: [],
      durationMs: 10,
      logTail: `e2e fake runner: ${request.purpose} is not simulated`,
    };
  }

  const body = JSON.stringify(runnerResultSchema.parse(result));
  const res = await fetch(request.callbackUrl, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json', 'x-hm-signature': signBody(secret, body) },
    body,
  });
  if (!res.ok) throw new Error(`callback status ${res.status}`);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error instanceof Error ? error.message : 'fake runner failed');
    process.exit(1);
  },
);
