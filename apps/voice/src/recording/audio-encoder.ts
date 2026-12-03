import { spawn } from 'node:child_process';
import { once } from 'node:events';

export interface RawAudioFormat {
  readonly sampleRate: number;
  readonly channels: 1 | 2;
}

/** Codifica PCM s16le intercalado a un contenedor comprimido (interfaz: los tests usan un falso). */
export interface AudioEncoder {
  readonly mimeType: 'audio/ogg';
  encode(pcm: Iterable<Buffer>, format: RawAudioFormat): Promise<Buffer>;
}

export interface FfmpegEncoderOptions {
  readonly binary?: string;
  readonly bitrateKbps?: number;
  readonly timeoutMs?: number;
}

// Tope de salida: 21 min a 32 kbps son ~5 MB; algo muy por encima indica un problema.
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/**
 * Ogg Opus con ffmpeg. Se lanza con un arreglo de argumentos fijo (nunca un shell) y sin datos
 * del usuario en la línea de comandos: el audio entra por stdin y sale por stdout.
 */
export class FfmpegOpusEncoder implements AudioEncoder {
  readonly mimeType = 'audio/ogg' as const;
  private readonly binary: string;
  private readonly bitrateKbps: number;
  private readonly timeoutMs: number;

  constructor(options: FfmpegEncoderOptions = {}) {
    this.binary = options.binary ?? 'ffmpeg';
    this.bitrateKbps = options.bitrateKbps ?? 32;
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  async encode(pcm: Iterable<Buffer>, format: RawAudioFormat): Promise<Buffer> {
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      '-f',
      's16le',
      '-ar',
      String(format.sampleRate),
      '-ac',
      String(format.channels),
      '-i',
      'pipe:0',
      '-c:a',
      'libopus',
      '-b:a',
      `${this.bitrateKbps}k`,
      '-application',
      'voip',
      '-f',
      'ogg',
      'pipe:1',
    ];
    // -nostdin solo evita la lectura interactiva; el audio llega por pipe:0.
    const child = spawn(this.binary, args, { stdio: ['pipe', 'pipe', 'ignore'], shell: false });
    const chunks: Buffer[] = [];
    let size = 0;
    const output = { tooLarge: false };
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_OUTPUT_BYTES) {
        output.tooLarge = true;
        child.kill('SIGKILL');
        return;
      }
      chunks.push(chunk);
    });
    // EPIPE si ffmpeg muere antes de leer todo: el código de salida decide.
    child.stdin.on('error', () => undefined);

    const timer = setTimeout(() => child.kill('SIGKILL'), this.timeoutMs);
    const exited = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => {
        resolve(code);
      });
    });

    try {
      for (const chunk of pcm) {
        if (child.stdin.destroyed) break;
        if (!child.stdin.write(chunk)) {
          await Promise.race([once(child.stdin, 'drain'), exited]);
        }
      }
      child.stdin.end();
      const code = await exited;
      if (output.tooLarge) throw new Error('Encoded audio too large');
      if (code !== 0) throw new Error(`ffmpeg exited with code ${String(code)}`);
      return Buffer.concat(chunks);
    } finally {
      clearTimeout(timer);
    }
  }
}
