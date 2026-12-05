'use client';

import { useEffect } from 'react';
import { EMBED_MESSAGE_TYPE } from '@/lib/careers/embed-protocol';

/**
 * Alto automático del iframe: avisa a la ventana que contiene la página cuánto mide el contenido.
 * El mensaje solo lleva el alto (nada privado), así que va a cualquier origen ('*'); el snippet
 * del sitio que lo inserta valida el origen y la ventana antes de usarlo.
 */
export function EmbedHeight() {
  useEffect(() => {
    if (window.parent === window) return;
    let last = 0;
    const post = () => {
      const height = Math.ceil(document.documentElement.getBoundingClientRect().height);
      if (height === last) return;
      last = height;
      window.parent.postMessage({ type: EMBED_MESSAGE_TYPE, height }, '*');
    };
    const observer = new ResizeObserver(post);
    observer.observe(document.documentElement);
    post();
    return () => {
      observer.disconnect();
    };
  }, []);
  return null;
}
