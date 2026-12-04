import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { staticSignalsSchema } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { maskSecrets, scanSecrets, scanText, shannonEntropy } from './secrets.js';

// Valores falsos armados en tiempo de ejecución: así el escáner de secretos de GitHub no los
// confunde con credenciales reales del repo.
const AWS_ID = ['AKIA', 'Q7ZK3M9X2B4N6P8R'].join('');
const GH_TOKEN = ['ghp', '_', 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE3fG5'].join('');
const GENERIC = ['s3cr', 'Et-Vq9#Lx2!Rt7Zp4Kw'].join('');
const PEM_BODY = 'MIIEpAIBAAKCAQEA1nXqY7b2Vf9T3kQmZp8RsW4hJ6cL0aG5eN2uB7dK9oP3iM1t';

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'hm-secrets-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('scanText', () => {
  it('finds each rule with path, line and rule id', () => {
    const text = [
      `const id = '${AWS_ID}';`,
      `token: "${GH_TOKEN}"`,
      `export const STRIPE_SECRET = "${GENERIC}";`,
      '-----BEGIN RSA PRIVATE KEY-----',
      PEM_BODY,
      '-----END RSA PRIVATE KEY-----',
    ].join('\n');
    const hits = scanText('src/config.ts', text).filter((h) => h.rule !== '');
    expect(hits.map((h) => [h.line, h.rule])).toEqual([
      [1, 'aws-access-key-id'],
      [2, 'github-token'],
      [3, 'generic-secret-assignment'],
      [4, 'private-key'],
    ]);
  });

  it('ignores placeholders, env reads and low-entropy values', () => {
    const text = [
      'const API_KEY = process.env.API_KEY;',
      "const DB_PASSWORD = 'changeme-changeme';",
      "const SECRET_KEY = 'aaaaaaaaaaaaaaaa';",
      "const cacheKey = 'tasks';",
      'JWT_SECRET=your-secret-here-please',
    ].join('\n');
    expect(scanText('.env.example', text)).toEqual([]);
  });

  it('measures entropy', () => {
    expect(shannonEntropy('aaaa')).toBe(0);
    expect(shannonEntropy(GENERIC)).toBeGreaterThan(3.5);
  });
});

describe('scanSecrets', () => {
  it('reports path:line:rule only; values come back separately for the redactor', async () => {
    await mkdir(path.join(tmp, 'src'));
    await mkdir(path.join(tmp, 'node_modules', 'x'), { recursive: true });
    await writeFile(path.join(tmp, 'src', 'aws.ts'), `\n\nexport const k = '${AWS_ID}';\n`);
    await writeFile(path.join(tmp, '.env'), `DB_PASSWORD=${GENERIC}\n`);
    // Dependencias, binarios y symlinks no se escanean.
    await writeFile(path.join(tmp, 'node_modules', 'x', 'i.js'), `const t = '${GH_TOKEN}';`);
    await writeFile(path.join(tmp, 'blob.bin'), Buffer.from([0, 1, 2, ...Buffer.from(GH_TOKEN)]));
    await symlink('/etc/hosts', path.join(tmp, 'link.txt'));

    const { signal, values } = await scanSecrets(tmp);
    expect(signal).toEqual({
      status: 'ok',
      total: 2,
      hits: [
        { path: '.env', line: 1, rule: 'generic-secret-assignment' },
        { path: 'src/aws.ts', line: 3, rule: 'aws-access-key-id' },
      ],
    });
    expect(values.sort()).toEqual([AWS_ID, GENERIC].sort());
    // El resultado serializado nunca lleva el valor y cumple el contrato.
    const json = JSON.stringify(staticSignalsSchema.parse({ secrets: signal }));
    expect(json).not.toContain(AWS_ID);
    expect(json).not.toContain(GENERIC);
    expect(json).not.toContain(GH_TOKEN);
  });

  it('collects the private key body for redaction but never reports it', async () => {
    await writeFile(
      path.join(tmp, 'id_rsa'),
      `-----BEGIN OPENSSH PRIVATE KEY-----\n${PEM_BODY}\n-----END OPENSSH PRIVATE KEY-----\n`,
    );
    const { signal, values } = await scanSecrets(tmp);
    expect(signal.hits).toEqual([{ path: 'id_rsa', line: 1, rule: 'private-key' }]);
    expect(values).toContain(PEM_BODY);
    expect(JSON.stringify(signal)).not.toContain(PEM_BODY);
  });
});

describe('maskSecrets', () => {
  it('masks values in free text such as a commit subject', () => {
    const out = maskSecrets(`chore: add key ${AWS_ID} and API_KEY=${GENERIC}`);
    expect(out).not.toContain(AWS_ID);
    expect(out).not.toContain(GENERIC);
    expect(out).toContain('chore: add key [REDACTED]');
  });
});
