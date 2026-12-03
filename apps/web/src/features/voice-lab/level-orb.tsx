'use client';

import { useEffect, useRef } from 'react';

/**
 * Avatar 2D de respaldo (sin WebGL o sin modelo .glb): anillo segmentado que reacciona a la voz.
 * Los colores se leen de los tokens CSS, nunca están fijos aquí.
 */
export function LevelOrb({ getLevel, active }: { getLevel: () => number; active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const styles = getComputedStyle(canvas);
    const amber = styles.getPropertyValue('--hm-amber').trim();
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
      for (let i = 0; i < SEGMENTS; i++) {
        const angle = (i / SEGMENTS) * Math.PI * 2 - Math.PI / 2;
        const wobble = reduced ? 0 : Math.sin(i * 1.7 + performance.now() / 180) * 0.5 + 0.5;
        const len = r * (0.12 + smooth * 0.55 * (0.6 + wobble * 0.4));
        ctx.strokeStyle = smooth > 0.02 ? amber : grid;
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
  }, [getLevel, active]);

  return <canvas ref={canvasRef} aria-hidden className="size-full" />;
}
