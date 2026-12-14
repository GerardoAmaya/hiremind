'use client';

import { useState } from 'react';

/** Lo que la paginación necesita de useCursorList. */
interface PagedSource<T> {
  readonly items: readonly T[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly loadMore: () => void;
}

/** Filas de una página (base 1) sobre lo ya cargado. */
export function pageSlice<T>(items: readonly T[], page: number, pageSize: number): readonly T[] {
  return items.slice((page - 1) * pageSize, page * pageSize);
}

/**
 * Paginación (anterior / siguiente) sobre una lista por cursor: muestra una página a la vez y pide
 * la siguiente al servidor solo cuando hace falta. Las páginas ya vistas quedan en memoria, así que
 * "Anterior" es inmediato. `key` es la de la lista: si cambia (otro filtro), vuelve a la página 1.
 */
export function usePagedList<T>(key: string, list: PagedSource<T>, pageSize: number) {
  // `wanted` puede ir una página por delante de lo cargado mientras llega la siguiente.
  const [state, setState] = useState({ key, wanted: 1 });
  const wanted = state.key === key ? state.wanted : 1;
  const loaded = list.items.length;
  // Nunca más allá de la última página con filas (p. ej. si la carga falló o se quitaron filas).
  const page = Math.min(wanted, Math.max(1, Math.ceil(loaded / pageSize)));
  const hasNext = loaded > page * pageSize || list.hasMore;

  const go = (target: number) => {
    if (target < page) {
      setState({ key, wanted: Math.max(1, target) });
    } else if (target > page && loaded > page * pageSize) {
      setState({ key, wanted: page + 1 });
    } else if (target > page && list.hasMore && !list.loadingMore) {
      setState({ key, wanted: page + 1 });
      list.loadMore();
    }
  };

  return {
    page,
    /** Páginas conocidas: la actual más una si hay siguiente (el total no se conoce). */
    pages: hasNext ? page + 1 : page,
    rows: pageSlice(list.items, page, pageSize),
    loadingNext: wanted > page && list.loadingMore,
    go,
  };
}
