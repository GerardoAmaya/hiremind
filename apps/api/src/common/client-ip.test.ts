import { describe, expect, it } from 'vitest';
import {
  clientIp,
  clientIpOptions,
  ipRateKey,
  isValidEdgeSecret,
  normalizeIp,
} from './client-ip.js';

const SECRET = 'edge-secret-for-tests-with-32-plus-chars';
const CLOUD_RUN = { edgeSecret: SECRET, trustProxy: true };

function req(headers: Record<string, string | string[]>, remoteAddress = '169.254.1.1') {
  return { headers, socket: { remoteAddress } };
}

describe('clientIp', () => {
  it('ignores a spoofed X-Forwarded-For on a direct call: only the Cloud Run entry counts', () => {
    // Cloud Run agrega la IP real (203.0.113.7) al final de lo que mandó el cliente.
    const honest = req({ 'x-forwarded-for': '203.0.113.7' });
    const spoofed = req({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8, 203.0.113.7' });
    expect(clientIp(honest, CLOUD_RUN)).toBe('203.0.113.7');
    expect(clientIp(spoofed, CLOUD_RUN)).toBe('203.0.113.7');
  });

  it('uses the forwarded client IP when the edge secret is valid', () => {
    const viaVercel = req({
      'x-hm-edge': SECRET,
      'x-hm-client-ip': '198.51.100.20',
      // Última entrada: la IP de salida de Vercel, que agregó Cloud Run.
      'x-forwarded-for': '198.51.100.20, 76.76.21.1',
    });
    expect(clientIp(viaVercel, CLOUD_RUN)).toBe('198.51.100.20');
    expect(clientIp(req({ 'x-hm-edge': SECRET, 'x-hm-client-ip': '2001:DB8::1' }), CLOUD_RUN)).toBe(
      '2001:db8::1',
    );
  });

  it('falls back to the Cloud Run hop when the secret is wrong, missing or not configured', () => {
    const headers = { 'x-hm-client-ip': '9.9.9.9', 'x-forwarded-for': '9.9.9.9, 203.0.113.7' };
    expect(clientIp(req({ ...headers, 'x-hm-edge': 'wrong-secret' }), CLOUD_RUN)).toBe(
      '203.0.113.7',
    );
    expect(clientIp(req({ ...headers, 'x-hm-edge': '' }), CLOUD_RUN)).toBe('203.0.113.7');
    expect(clientIp(req(headers), CLOUD_RUN)).toBe('203.0.113.7');
    // Sin EDGE_PROXY_SECRET en la API, ni el valor correcto abre la puerta.
    expect(clientIp(req({ ...headers, 'x-hm-edge': SECRET }), { trustProxy: true })).toBe(
      '203.0.113.7',
    );
  });

  it('rejects a malformed x-hm-client-ip even with a valid secret', () => {
    const base = { 'x-hm-edge': SECRET, 'x-forwarded-for': '76.76.21.1' };
    for (const bad of ['spoof', '1.2.3.4, 5.6.7.8', '999.1.1.1', '1.2.3.4:80', '', ' ']) {
      expect(clientIp(req({ ...base, 'x-hm-client-ip': bad }), CLOUD_RUN)).toBe('76.76.21.1');
    }
    // Cabecera repetida: se une como lista y se rechaza.
    expect(clientIp(req({ ...base, 'x-hm-client-ip': ['1.1.1.1', '2.2.2.2'] }), CLOUD_RUN)).toBe(
      '76.76.21.1',
    );
  });

  it('uses the socket address when no proxy is trusted (local)', () => {
    const local = req({ 'x-forwarded-for': '1.2.3.4' }, '::ffff:127.0.0.1');
    expect(clientIp(local, { trustProxy: false })).toBe('127.0.0.1');
    expect(clientIp({ headers: {} }, { trustProxy: false })).toBe('unknown');
  });

  it('uses the socket address when the trusted XFF entry is malformed', () => {
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4, garbage' }), CLOUD_RUN)).toBe('169.254.1.1');
  });
});

describe('clientIp helpers', () => {
  it('compares the edge secret exactly', () => {
    expect(isValidEdgeSecret(SECRET, SECRET)).toBe(true);
    expect(isValidEdgeSecret(`${SECRET}x`, SECRET)).toBe(false);
    expect(isValidEdgeSecret(undefined, SECRET)).toBe(false);
  });

  it('normalizes only literal IPs', () => {
    expect(normalizeIp(' 10.0.0.1 ')).toBe('10.0.0.1');
    expect(normalizeIp('::FFFF:10.0.0.1')).toBe('10.0.0.1');
    expect(normalizeIp('localhost')).toBeUndefined();
    expect(normalizeIp(undefined)).toBeUndefined();
  });

  it('derives the options from the env', () => {
    expect(clientIpOptions({ EDGE_PROXY_SECRET: SECRET, TRUST_PROXY_HOPS: 1 })).toEqual(CLOUD_RUN);
    expect(clientIpOptions({ EDGE_PROXY_SECRET: undefined, TRUST_PROXY_HOPS: 0 })).toEqual({
      edgeSecret: undefined,
      trustProxy: false,
    });
  });
});

describe('ipRateKey', () => {
  it('keeps IPv4 and unknown as they are', () => {
    expect(ipRateKey('203.0.113.7')).toBe('203.0.113.7');
    expect(ipRateKey('unknown')).toBe('unknown');
  });

  it('groups IPv6 by its /64 so rotating addresses inside it shares one bucket', () => {
    const a = ipRateKey('2001:db8:abcd:12:1111:2222:3333:4444');
    const b = ipRateKey('2001:db8:abcd:12::9');
    const c = ipRateKey('2001:0db8:abcd:0012:ffff::1');
    expect(a).toBe('2001:db8:abcd:12::/64');
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(ipRateKey('2001:db8:abcd:13::1')).not.toBe(a);
    expect(ipRateKey('::1')).toBe('0:0:0:0::/64');
    expect(ipRateKey('fe80::1')).toBe('fe80:0:0:0::/64');
  });
});
