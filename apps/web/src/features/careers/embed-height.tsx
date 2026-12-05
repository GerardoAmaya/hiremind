'use client';

import { useEffect } from 'react';
import { EMBED_CONTENT_ID, EMBED_MESSAGE_TYPE } from '@/lib/careers/embed-protocol';

/**
 * Alto automático del iframe: avisa a la ventana que contiene la página cuánto mide el contenido.
 * Se mide el <main> (EMBED_CONTENT_ID), no <html>: <html> lleva h-full y siempre mediría el alto
 * del propio iframe, así que nunca crecería ni se encogería. El ResizeObserver sobre el contenido
 * avisa tanto al crecer (más tarjetas, columna más angosta) como al encogerse (pasa a 2 columnas).
 * El mensaje solo lleva el alto (nada privado), así que va a cualquier origen ('*'); el snippet
 * del sitio que lo inserta valida el origen y la ventana antes de usarlo.
 */
export function EmbedHeight({ targetId = EMBED_CONTENT_ID }: { readonly targetId?: string }) {
  useEffect(() => {
    if (window.parent === window) return;
    const target = document.getElementById(targetId);
    if (target === null) return;
    let last = 0;
    const post = () => {
      const height = Math.ceil(target.getBoundingClientRect().height);
      if (height <= 0 || height === last) return;
      last = height;
      window.parent.postMessage({ type: EMBED_MESSAGE_TYPE, height }, '*');
    };
    const observer = new ResizeObserver(post);
    observer.observe(target);
    post();
    return () => {
      observer.disconnect();
    };
  }, [targetId]);
  return null;
}
