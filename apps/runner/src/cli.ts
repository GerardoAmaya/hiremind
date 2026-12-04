import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  decodeRequestB64,
  InvalidEnvError,
  InvalidRequestError,
  parseEnv,
  parseRequest,
  REQUEST_MAX_BYTES,
} from './request.js';
import { runAndReport } from './run.js';

/**
 * CLI del runner de tests ocultos.
 *
 *   node dist/cli.js run                         # petición JSON por stdin
 *   node dist/cli.js run --request-b64 <b64url>  # petición en base64url (GitHub Actions)
 *
 * Entorno: HIDDEN_TESTS_KEY, RUNNER_SHARED_SECRET, GITHUB_TOKEN (solo workspaces `repo`) y, para
 * repos de empresa (F4.6), GITHUB_APP_ID y GITHUB_APP_PRIVATE_KEY.
 * Códigos de salida: 0 resultado entregado (aunque fallen tests), 1 error interno (entregado),
 * 2 petición o entorno inválidos (sin entregar), 3 no se pudo entregar el resultado.
 */

const USAGE = 'usage: hiremind-runner run [--request-b64 <base64url>]  (or JSON on stdin)';

/** apps/runner: dist/cli.js y src/cli.ts están ambos un nivel por debajo. */
const RUNNER_HOME = fileURLToPath(new URL('..', import.meta.url));

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > REQUEST_MAX_BYTES) throw new InvalidRequestError('size');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { 'request-b64': { type: 'string' }, help: { type: 'boolean', short: 'h' } },
    });
  } catch {
    console.error(USAGE);
    return 2;
  }
  if (parsed.values.help) {
    console.error(USAGE);
    return 0;
  }
  if (parsed.positionals[0] !== 'run' || parsed.positionals.length !== 1) {
    console.error(USAGE);
    return 2;
  }

  try {
    const env = parseEnv(process.env);
    const b64 = parsed.values['request-b64'];
    const raw = b64 !== undefined ? decodeRequestB64(b64) : await readStdin();
    const request = parseRequest(raw, env.RUNNER_ALLOW_INSECURE_HTTP === '1');
    console.error(`[runner] run ${request.runId} (${request.purpose}, ${request.workspace.kind})`);
    const { result, exitCode } = await runAndReport(request, env, process.env, {
      runnerHome: RUNNER_HOME,
      progress: (line) => {
        console.error(line);
      },
    });
    const passed = result.tests.filter((t) => t.status === 'passed').length;
    console.error(
      `[runner] ${result.outcome}${result.errorCode ? ` (${result.errorCode})` : ''}: ` +
        `${passed}/${result.tests.length} passed in ${Math.round(result.durationMs / 1000)}s`,
    );
    return exitCode;
  } catch (err) {
    // Mensajes genéricos: nunca se imprime el contenido de la petición ni del entorno.
    if (err instanceof InvalidRequestError || err instanceof InvalidEnvError) {
      console.error(`[runner] ${err.message}`);
      return 2;
    }
    console.error('[runner] internal error before the run started');
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
