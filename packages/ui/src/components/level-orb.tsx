'use client';

import { useEffect, useRef } from 'react';

const TONE_VAR = { amber: '--hm-amber', candidate: '--hm-cyan' } as const;

export interface LevelOrbProps {
  /** Nivel de audio [0, 1]; se lee en cada cuadro. */
  readonly getLevel: () => number;
  readonly active: boolean;
  readonly tone?: keyof typeof TONE_VAR;
  /** Giro lento del anillo (p. ej. "pensando"). Se apaga con prefers-reduced-motion. */
  readonly spin?: boolean;
}

/**
 * Anillo segmentado que reacciona a la voz. Es el avatar 2D de respaldo (sin WebGL o sin modelo
 * .glb). Los colores se leen de los tokens CSS, nunca están fijos aquí. Decorativo (aria-hidden):
 * el estado se comunica con texto aparte.
 */
export function LevelOrb({ getLevel, active, tone = 'amber', spin = false }: LevelOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const styles = getComputedStyle(canvas);
    const accent = styles.getPropertyValue(TONE_VAR[tone]).trim();
    const grid = styles.getPropertyValue('--hm-border').trim();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const SEGMENTS = 48;
    let frame = 0;
    let smooth = 0;

    const draw = () => {
      const { width, height } = canvas;
      const level = active ? getLevel() : 0;
      smooth += (level - smooth) * 0.25;
      ctx.clearRect(0, 0, width, height);
      const cx = width / 2;
      const cy = height / 2;
      const r = Math.min(width, height) * 0.28;
      const now = performance.now();
      const offset = spin && !reduced ? now / 2400 : 0;
      for (let i = 0; i < SEGMENTS; i++) {
        const angle = (i / SEGMENTS) * Math.PI * 2 - Math.PI / 2 + offset;
        const wobble = reduced ? 0 : Math.sin(i * 1.7 + now / 180) * 0.5 + 0.5;
        const len = r * (0.12 + smooth * 0.55 * (0.6 + wobble * 0.4));
        // Pensando: un arco encendido que recorre el anillo.
        const lit = smooth > 0.02 || (spin && i % 12 < 3);
        ctx.strokeStyle = lit ? accent : grid;
        ctx.lineWidth = Math.max(2, width / 160);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
        ctx.lineTo(cx + Math.cos(angle) * (r + len), cy + Math.sin(angle) * (r + len));
        ctx.stroke();
      }
      frame = requestAnimationFrame(draw);
    };
    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      canvas.width = canvas.clientWidth * ratio;
      canvas.height = canvas.clientHeight * ratio;
    };
    resize();
    window.addEventListener('resize', resize);
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
    };
  }, [getLevel, active, tone, spin]);

  return <canvas ref={canvasRef} aria-hidden className="size-full" />;
}
