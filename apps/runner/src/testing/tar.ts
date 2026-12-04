import { gzipSync } from 'node:zlib';

/** Utilidades SOLO para tests: tarballs ustar armados a mano (como los de `git archive`). */

/** Arma una entrada tar ustar (cabecera + datos rellenos a 512). */
export function entry(
  name: string,
  data: string | Buffer = '',
  opts: { type?: string; mode?: number; prefix?: string } = {},
): Buffer {
  const body = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const h = Buffer.alloc(512);
  h.write(name.slice(0, 100), 0, 'utf8');
  h.write(`${(opts.mode ?? 0o644).toString(8).padStart(7, '0')}\0`, 100, 'ascii');
  h.write('0000000\0', 108, 'ascii');
  h.write('0000000\0', 116, 'ascii');
  h.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  h.write('00000000000\0', 136, 'ascii');
  h.write('        ', 148, 'ascii');
  h.write(opts.type ?? '0', 156, 'ascii');
  h.write('ustar\0', 257, 'ascii');
  h.write('00', 263, 'ascii');
  if (opts.prefix) h.write(opts.prefix, 345, 'utf8');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
  return Buffer.concat([h, body, pad]);
}

export function pax(records: Record<string, string>, type: 'x' | 'g'): Buffer {
  const lines = Object.entries(records).map(([k, v]) => {
    const rest = ` ${k}=${v}\n`;
    let len = rest.length + 1;
    while (`${String(len)}${rest}`.length !== len) len = `${String(len)}${rest}`.length;
    return `${String(len)}${rest}`;
  });
  return entry('pax_header', lines.join(''), { type });
}

export function tarGz(...entries: Buffer[]): Buffer {
  return gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
}
