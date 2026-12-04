import { ImageResponse } from 'next/og';

// Imagen OpenGraph generada en el build (estática, sin APIs de petición). Los colores repiten los
// tokens de Mission Control (tokens.css): Satori dibuja a PNG y no lee variables CSS.
export const alt = 'HireMind AI · The full technical interview, led by AI. With evidence.';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const TOKENS = {
  bg: '#0b0c0e',
  grid: '#15181d',
  border: '#2a2f38',
  text: '#ecedee',
  text2: '#b7bcc6',
  amber: '#ffb224',
  cyan: '#5ce1e6',
  pass: '#3ddc97',
} as const;

const STAGES = ['VOICE ROUND', '3 USER STORIES · 1H', 'AI CODE REVIEW', 'VOICE DEFENSE', 'REPORT'];

export default function OpengraphImage() {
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
        fontFamily: 'monospace',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          fontSize: 24,
          color: TOKENS.amber,
          letterSpacing: 4,
        }}
      >
        <div style={{ width: 16, height: 16, backgroundColor: TOKENS.amber }} />
        HIREMIND AI // MISSION CONTROL
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div
          style={{
            display: 'flex',
            fontSize: 76,
            fontWeight: 700,
            lineHeight: 1.02,
            fontFamily: 'sans-serif',
          }}
        >
          The full technical interview, led by AI.
        </div>
        <div
          style={{
            display: 'flex',
            fontSize: 76,
            fontWeight: 700,
            color: TOKENS.amber,
            fontFamily: 'sans-serif',
          }}
        >
          With evidence.
        </div>
      </div>
      <div style={{ display: 'flex', gap: 12 }}>
        {STAGES.map((stage, i) => (
          <div
            key={stage}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 14px',
              border: `2px solid ${i === 0 ? TOKENS.cyan : i === STAGES.length - 1 ? TOKENS.pass : TOKENS.border}`,
              color: i === 0 ? TOKENS.cyan : i === STAGES.length - 1 ? TOKENS.pass : TOKENS.text2,
              fontSize: 20,
            }}
          >
            {String(i + 1).padStart(2, '0')} {stage}
          </div>
        ))}
      </div>
    </div>,
    size,
  );
}
