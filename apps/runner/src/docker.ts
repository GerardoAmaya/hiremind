import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { execArgs, type ExecResult } from './process.js';

/**
 * Envoltorio mínimo del CLI de Docker. Todo con arreglos de argumentos; los nombres de
 * contenedores y redes los genera el runner (nunca vienen de la petición).
 */

/** Límites de cada contenedor del candidato y de los tests. */
export function sandboxFlags(opts: { pidsLimit?: number } = {}): string[] {
  return [
    '--cpus',
    '1',
    '--memory',
    '1g',
    '--memory-swap',
    '1g',
    '--pids-limit',
    String(opts.pidsLimit ?? 256),
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
  ];
}

export const SANDBOX_FLAGS: readonly string[] = sandboxFlags();

export interface DockerOptions {
  bin: string;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}

export class Docker {
  constructor(private readonly options: DockerOptions) {}

  exec(args: readonly string[], timeoutMs: number, maxOutputBytes?: number): Promise<ExecResult> {
    return execArgs(this.options.bin, args, {
      timeoutMs,
      env: this.options.env,
      ...(this.options.signal ? { signal: this.options.signal } : {}),
      ...(maxOutputBytes ? { maxOutputBytes } : {}),
    });
  }

  async isAvailable(): Promise<boolean> {
    // Sin la señal de la corrida: también se usa para decidir si saltar tests.
    const res = await execArgs(this.options.bin, ['version', '--format', '{{.Server.Version}}'], {
      timeoutMs: 15_000,
      env: this.options.env,
    });
    return res.code === 0;
  }

  /** Construye la imagen si el tag local (hash del contexto) no existe todavía. */
  async ensureImage(repository: string, contextDir: string): Promise<{ tag: string; log: string }> {
    const tag = `${repository}:${await hashDirectory(contextDir)}`;
    const inspect = await this.exec(['image', 'inspect', '--format', '{{.Id}}', tag], 30_000);
    if (inspect.code === 0) return { tag, log: '' };
    const build = await this.exec(['build', '-t', tag, contextDir], 10 * 60_000);
    if (build.code !== 0) {
      throw new Error(`image_build_failed: ${repository}\n${build.stderr.slice(-2000)}`);
    }
    return { tag, log: `built image ${tag}\n` };
  }

  /** Limpieza que nunca lanza ni respeta la cancelación: siempre debe correr. */
  async removeContainers(names: readonly string[]): Promise<void> {
    if (names.length === 0) return;
    await execArgs(this.options.bin, ['rm', '-f', '-v', ...names], {
      timeoutMs: 30_000,
      env: this.options.env,
    });
  }

  async removeNetwork(name: string): Promise<void> {
    await execArgs(this.options.bin, ['network', 'rm', name], {
      timeoutMs: 30_000,
      env: this.options.env,
    });
  }
}

/** Hash estable del contenido de un directorio pequeño (contexto de una imagen). */
export async function hashDirectory(dir: string): Promise<string> {
  const hash = createHash('sha256');
  const walk = async (current: string): Promise<void> => {
    const entries = (await readdir(current, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      if (entry.name === 'node_modules') continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        hash.update(path.relative(dir, full));
        hash.update('\0');
        hash.update(await readFile(full));
        hash.update('\0');
      }
    }
  };
  await walk(dir);
  return hash.digest('hex').slice(0, 16);
}
