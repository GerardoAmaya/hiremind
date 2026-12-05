'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { cn } from '../cn';

/** Tokens de marca de un tema (mismos nombres que brandThemeSchema de @hiremind/shared). */
export interface BrandScopeTokens {
  readonly brand: string;
  readonly brandText: string;
  readonly brandMark: string;
  readonly onBrand: string;
  readonly brandHover: string;
}

const HEX = /^#[0-9a-f]{6}$/;
const VARS = [
  ['--hm-brand', 'brand'],
  ['--hm-brand-text', 'brandText'],
  ['--hm-brand-mark', 'brandMark'],
  ['--hm-on-brand', 'onBrand'],
  ['--hm-brand-hover', 'brandHover'],
] as const;

export interface BrandScopeProps {
  /** Tema fijo de la isla (vista previa de oscuro y claro lado a lado). */
  readonly theme: 'dark' | 'light';
  /** Tokens del tema; null = el ámbar del sistema (la regla base de careers.css). */
  readonly tokens: BrandScopeTokens | null;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}

/**
 * Isla de vista previa de la marca de una empresa: un tema fijo (data-theme) con el scope
 * [data-careers-brand], cuyas variables se fijan por CSSOM (style.setProperty), nunca con un
 * atributo style (la CSP con nonce no lo admite en el HTML del servidor). Solo acepta #rrggbb: un
 * valor distinto deja el ámbar. Para ajustes (cliente); la página pública usa un <style nonce>.
 */
export function BrandScope({ theme, tokens, className, children }: BrandScopeProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (node === null) return;
    const valid = tokens !== null && VARS.every(([, key]) => HEX.test(tokens[key]));
    for (const [name, key] of VARS) {
      if (valid) node.style.setProperty(name, tokens[key]);
      else node.style.removeProperty(name);
    }
  }, [tokens]);
  return (
    <div
      ref={ref}
      data-theme={theme}
      data-careers-brand=""
      className={cn('bg-background text-foreground', className)}
    >
      {children}
    </div>
  );
}
