// Solo servidor: imágenes OpenGraph de la página de empleos (next/og, Satori a PNG).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { LOGO_MAX_BYTES, logoMimeTypeSchema, orgSlugParamSchema } from '@hiremind/shared';
import { logoPath } from './posting';

export const OG_SIZE = { width: 1200, height: 630 } as const;

/**
 * Colores de Mission Control (tokens.css, tema oscuro): Satori dibuja a PNG y no lee variables
 * CSS. Si cambian los tokens, cambian aquí.
 */
const TOKENS = {
  bg: '#0b0c0e',
  grid: '#15181d',
  border: '#2a2f38',
  control: '#646b78',
  text: '#ecedee',
  text2: '#b7bcc6',
  text3: '#8a919e',
  amber: '#ffb224',
  plate: '#ecedee',
} as const;

// Fuentes empaquetadas en el repo (OFL, ver assets/fonts): nada se descarga en tiempo de ejecución.
let fontsPromise: Promise<{ name: string; data: Buffer; weight: 400 | 600 }[]> | null = null;
function loadFonts() {
  fontsPromise ??= Promise.all([
    readFile(join(process.cwd(), 'assets/fonts/IBMPlexSans-Regular.woff')),
    readFile(join(process.cwd(), 'assets/fonts/IBMPlexSansCondensed-SemiBold.woff')),
    readFile(join(process.cwd(), 'assets/fonts/IBMPlexMono-Regular.woff')),
  ]).then(([sans, condensed, mono]) => [
    { name: 'Plex Sans', data: sans, weight: 400 as const },
    { name: 'Plex Condensed', data: condensed, weight: 600 as const },
    { name: 'Plex Mono', data: mono, weight: 400 as const },
  ]);
  return fontsPromise;
}

/**
 * Logo como data URL, leído de NUESTRA API (API_URL del servidor, nunca una URL del usuario), con
 * el slug y la versión validados, el tipo en lista blanca y el tamaño acotado. Sin logo: null.
 */
export async function logoDataUrl(slug: string, version: string | null): Promise<string | null> {
  const apiUrl = process.env.API_URL;
  const path = logoPath(slug, version);
  if (!apiUrl || path === null || !orgSlugParamSchema.safeParse(slug).success) return null;
  try {
    const response = await fetch(`${apiUrl.replace(/\/+$/, '')}${path.replace(/^\/api/, '')}`, {
      signal: AbortSignal.timeout(3000),
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const type = logoMimeTypeSchema.safeParse(response.headers.get('content-type'));
    if (!type.success) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > LOGO_MAX_BYTES) return null;
    return `data:${type.data};base64,${bytes.toString('base64')}`;
  } catch {
    return null;
  }
}

function truncate(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export interface CareersOgInput {
  readonly orgName: string;
  readonly logo: string | null;
  /** Texto junto a la marca (por defecto, el nombre de la empresa). */
  readonly eyebrow?: string | null;
  /** Título grande (puesto o nombre de la empresa). */
  readonly title: string;
  /** Línea bajo el título (extracto o "sobre nosotros"). */
  readonly subtitle?: string | null;
  /** Lectura grande en ámbar (p. ej. "5 plazas abiertas"); solo en la tarjeta de la empresa. */
  readonly readout?: string | null;
  /** Datos cortos en chips (nivel, modalidad, contrato, ubicación). */
  readonly chips: readonly string[];
  readonly footer: string;
}

/** Tarjeta de 1200×630: grafito con cuadrícula, ámbar y la familia IBM Plex. */
export async function careersOgImage(input: CareersOgInput): Promise<ImageResponse> {
  const fonts = await loadFonts();
  const initial = Array.from(input.orgName.trim())[0]?.toUpperCase() ?? '·';
  const title = truncate(input.title, 90);
  const titleSize = title.length > 48 ? 64 : 84;
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 64,
        backgroundColor: TOKENS.bg,
        backgroundImage: `linear-gradient(${TOKENS.grid} 1px, transparent 1px), linear-gradient(90deg, ${TOKENS.grid} 1px, transparent 1px)`,
        backgroundSize: '32px 32px',
        color: TOKENS.text,
        fontFamily: 'Plex Sans',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
        <div
          style={{
            width: 96,
            height: 96,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: `2px solid ${TOKENS.amber}`,
            padding: 8,
          }}
        >
          {input.logo !== null ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: TOKENS.plate,
                padding: 6,
              }}
            >
              {/* Satori necesita <img> con data URL; no es HTML del navegador. */}
              {/* eslint-disable-next-line @next/next/no-img-element -- imagen dentro de next/og */}
              <img
                src={input.logo}
                alt=""
                width={64}
                height={64}
                style={{ objectFit: 'contain', width: 64, height: 64 }}
              />
            </div>
          ) : (
            <div
              style={{
                display: 'flex',
                fontFamily: 'Plex Condensed',
                fontWeight: 600,
                fontSize: 56,
                color: TOKENS.amber,
              }}
            >
              {initial}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', fontSize: 34, color: TOKENS.text2 }}>
          {truncate(input.eyebrow ?? input.orgName, 40)}
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div
          style={{
            display: 'flex',
            fontFamily: 'Plex Condensed',
            fontWeight: 600,
            fontSize: titleSize,
            lineHeight: 1.02,
            letterSpacing: -1,
            maxWidth: 1000,
          }}
        >
          {title}
        </div>
        {input.readout ? (
          <div
            style={{ display: 'flex', fontFamily: 'Plex Mono', fontSize: 40, color: TOKENS.amber }}
          >
            {input.readout}
          </div>
        ) : null}
        {input.subtitle ? (
          <div style={{ display: 'flex', fontSize: 28, color: TOKENS.text2, maxWidth: 980 }}>
            {truncate(input.subtitle, 120)}
          </div>
        ) : null}
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, maxWidth: 820 }}>
          {input.chips.slice(0, 4).map((chip, index) => (
            <div
              key={chip}
              style={{
                display: 'flex',
                padding: '8px 14px',
                border: `2px solid ${index === 0 ? TOKENS.amber : TOKENS.control}`,
                color: index === 0 ? TOKENS.text : TOKENS.text2,
                fontSize: 24,
              }}
            >
              {truncate(chip, 32)}
            </div>
          ))}
        </div>
        <div
          style={{ display: 'flex', fontFamily: 'Plex Mono', fontSize: 20, color: TOKENS.text3 }}
        >
          {input.footer}
        </div>
      </div>
    </div>,
    { ...OG_SIZE, fonts },
  );
}
