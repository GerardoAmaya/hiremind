import { gzipSync } from 'node:zlib';

/** Entrada de un tarball de prueba (formato ustar, como los de GitHub). */
export interface TarEntry {
  name: string;
  content?: string | Buffer;
  /** '0' archivo, '5' directorio, '2' symlink, '1' hardlink, '3' dispositivo, 'x' pax, 'g' global. */
  type?: string;
  mode?: number;
  linkName?: string;
}

function header(entry: TarEntry, size: number): Buffer {
  const block = Buffer.alloc(512, 0);
  block.write(entry.name.slice(0, 100), 0, 'utf8');
  block.write(`${(entry.mode ?? 0o644).toString(8).padStart(7, '0')}\0`, 100, 'ascii');
  block.write('0000000\0', 108, 'ascii');
  block.write('0000000\0', 116, 'ascii');
  block.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  block.write('00000000000\0', 136, 'ascii');
  block.write('        ', 148, 'ascii');
  block.write(entry.type ?? '0', 156, 'ascii');
  if (entry.linkName !== undefined) block.write(entry.linkName, 157, 'utf8');
  block.write('ustar\0', 257, 'ascii');
  block.write('00', 263, 'ascii');
  let sum = 0;
  for (const b of block) sum += b;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  return block;
}

/** Registro pax `"<len> path=<valor>\n"` (el largo se cuenta a sí mismo). */
export function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let len = body.length + 1;
  while (String(len).length + body.length !== len) len = String(len).length + body.length;
  return `${String(len)}${body}`;
}

/** Tar sin comprimir (para corromperlo a mano en los tests). */
export function buildTar(entries: readonly TarEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const data =
      entry.content === undefined
        ? Buffer.alloc(0)
        : Buffer.isBuffer(entry.content)
          ? entry.content
          : Buffer.from(entry.content, 'utf8');
    parts.push(header(entry, data.length));
    parts.push(data);
    const pad = (512 - (data.length % 512)) % 512;
    parts.push(Buffer.alloc(pad, 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  return Buffer.concat(parts);
}

/** Tarball .tar.gz como el de `GET /repos/:o/:r/tarball/:sha`. */
export function buildTarball(entries: readonly TarEntry[]): Buffer {
  return gzipSync(buildTar(entries));
}

/** Atajo: repo con raíz `<root>/` y los archivos dados (ruta -> contenido). */
export function repoTarball(files: Record<string, string>, root = 'acme-api-abc1234'): Buffer {
  return buildTarball([
    { name: 'pax_global_header', type: 'g', content: paxRecord('comment', 'a'.repeat(40)) },
    { name: `${root}/`, type: '5', mode: 0o755 },
    ...Object.entries(files).map(([path, content]) => ({ name: `${root}/${path}`, content })),
  ]);
}
