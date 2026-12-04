import type { DefenseSnapshot, ServerMessage } from '@hiremind/shared';

/** Lo que el entrevistador señaló por última vez (show_code / show_evidence del gateway). */
export type Pointed =
  | {
      readonly kind: 'code';
      readonly questionId: string;
      readonly path: string;
      readonly startLine: number;
      readonly endLine: number;
      readonly atMs: number;
      /** Sube con cada resaltado: el mismo rango otra vez vuelve a barrer y a centrarse. */
      readonly seq: number;
    }
  | {
      readonly kind: 'evidence';
      readonly questionId: string;
      readonly ref: string;
      readonly atMs: number;
      readonly seq: number;
    };

/** Lo que el candidato tiene abierto: un archivo (modo code) o una sección (modo evidence). */
export type ViewTarget =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'item'; readonly ref: string };

export interface ViewerState {
  readonly snapshot: DefenseSnapshot | null;
  readonly pointed: Pointed | null;
  readonly view: ViewTarget | null;
  /** Sube al pulsar "volver a lo señalado": el editor vuelve a centrar el rango. */
  readonly seq: number;
}

export type ViewerEvent =
  | { readonly type: 'snapshot'; readonly snapshot: DefenseSnapshot }
  | { readonly type: 'message'; readonly message: ServerMessage }
  | { readonly type: 'browse'; readonly target: ViewTarget }
  | { readonly type: 'back' };

export const initialViewerState: ViewerState = {
  snapshot: null,
  pointed: null,
  view: null,
  seq: 0,
};

function firstTarget(snapshot: DefenseSnapshot): ViewTarget | null {
  if (snapshot.mode === 'code') {
    const file = snapshot.files[0];
    return file ? { kind: 'file', path: file.path } : null;
  }
  const item = snapshot.items[0];
  return item ? { kind: 'item', ref: item.ref } : null;
}

function targetOf(pointed: Pointed): ViewTarget {
  return pointed.kind === 'code'
    ? { kind: 'file', path: pointed.path }
    : { kind: 'item', ref: pointed.ref };
}

/** ¿Existe en el snapshot lo señalado? Sin snapshot todavía se acepta (se resuelve al llegar). */
export function existsInSnapshot(snapshot: DefenseSnapshot | null, pointed: Pointed): boolean {
  if (!snapshot) return true;
  if (pointed.kind === 'code') {
    return snapshot.mode === 'code' && snapshot.files.some((f) => f.path === pointed.path);
  }
  return snapshot.mode === 'evidence' && snapshot.items.some((i) => i.ref === pointed.ref);
}

export function sameTarget(a: ViewTarget | null, b: ViewTarget | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  return a.kind === 'file'
    ? a.path === (b as { path: string }).path
    : a.ref === (b as { ref: string }).ref;
}

/**
 * Estado del panel derecho de la defensa. Un resaltado nuevo SIEMPRE abre lo señalado (el
 * entrevistador está hablando de eso); luego el candidato navega libre y "volver" lo regresa.
 * Lo que no existe en el snapshot se ignora (el gateway ya validó, pero no confiamos a ciegas).
 */
export function viewerReducer(state: ViewerState, event: ViewerEvent): ViewerState {
  switch (event.type) {
    case 'snapshot': {
      const snapshot = event.snapshot;
      const pointed =
        state.pointed && existsInSnapshot(snapshot, state.pointed) ? state.pointed : null;
      const view =
        (pointed ? targetOf(pointed) : null) ??
        (state.view && viewExists(snapshot, state.view) ? state.view : firstTarget(snapshot));
      return { ...state, snapshot, pointed, view };
    }
    case 'message': {
      const m = event.message;
      let pointed: Pointed;
      const seq = state.seq + 1;
      if (m.type === 'show_code') {
        pointed = {
          kind: 'code',
          questionId: m.questionId,
          path: m.path,
          startLine: m.startLine,
          endLine: m.endLine,
          atMs: m.atMs,
          seq,
        };
      } else if (m.type === 'show_evidence') {
        pointed = { kind: 'evidence', questionId: m.questionId, ref: m.ref, atMs: m.atMs, seq };
      } else {
        return state;
      }
      if (!existsInSnapshot(state.snapshot, pointed)) return state;
      return { ...state, pointed, view: targetOf(pointed), seq };
    }
    case 'browse':
      return viewExists(state.snapshot, event.target) ? { ...state, view: event.target } : state;
    case 'back': {
      if (!state.pointed) return state;
      const seq = state.seq + 1;
      return { ...state, view: targetOf(state.pointed), pointed: { ...state.pointed, seq }, seq };
    }
  }
}

function viewExists(snapshot: DefenseSnapshot | null, target: ViewTarget): boolean {
  if (!snapshot) return false;
  if (target.kind === 'file') {
    return snapshot.mode === 'code' && snapshot.files.some((f) => f.path === target.path);
  }
  return snapshot.mode === 'evidence' && snapshot.items.some((i) => i.ref === target.ref);
}

/** El candidato está mirando otra cosa que lo señalado (se ofrece "volver"). */
export function isAway(state: ViewerState): boolean {
  return state.pointed !== null && !sameTarget(state.view, targetOf(state.pointed));
}

/** Nombre corto de un archivo para pestañas (`src/users/service.ts` -> `service.ts`). */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Etiqueta de rango: "12" o "12-18". */
export function lineRangeLabel(startLine: number, endLine: number): string {
  return startLine === endLine ? String(startLine) : `${String(startLine)}-${String(endLine)}`;
}
