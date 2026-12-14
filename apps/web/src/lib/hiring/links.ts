/** Solo http(s): los links los escribe el aspirante y se pintan como texto con enlace inerte. */
export function safeExternalLink(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

const KNOWN_HOSTS: readonly (readonly [string, string])[] = [
  ['github.com', 'GitHub'],
  ['linkedin.com', 'LinkedIn'],
  ['gitlab.com', 'GitLab'],
];

/** Etiqueta corta del enlace: la red si es conocida, si no el dominio. */
export function linkLabel(raw: string): string {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
    const known = KNOWN_HOSTS.find(([domain]) => host === domain || host.endsWith(`.${domain}`));
    return known ? known[1] : host;
  } catch {
    return raw;
  }
}
