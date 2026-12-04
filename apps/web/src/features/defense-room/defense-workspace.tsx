'use client';

import { useTranslations } from 'next-intl';
import { lazy, Suspense, useEffect, useRef } from 'react';
import type { DefenseSnapshot } from '@hiremind/shared';
import {
  Button,
  cn,
  MonoLabel,
  Notice,
  Skeleton,
  StatusChip,
  TabStrip,
  tabPanelId,
  usePrefersReducedMotion,
} from '@hiremind/ui';
import {
  baseName,
  isAway,
  lineRangeLabel,
  type Pointed,
  type ViewerState,
  type ViewTarget,
} from '@/lib/defense/viewer';

// El editor (CodeMirror) solo se descarga cuando hay código que mostrar: fuera del JS inicial.
const CodeView = lazy(() => import('@hiremind/ui/code-view'));

const FILES_ID = 'defense-file';
const ITEMS_ID = 'defense-item';

export type SnapshotLoad = 'idle' | 'loading' | 'error';

/**
 * Panel derecho de la defensa: el código del candidato (modo code) o las secciones de su entrega
 * (modo evidence), de solo lectura. Lo que el entrevistador señala se abre solo, con la banda
 * ámbar y un aviso para lectores de pantalla; el candidato puede navegar y volver.
 */
export function DefenseWorkspace({
  viewer,
  load,
  nonce,
  onBrowse,
  onBack,
  onRetry,
}: {
  viewer: ViewerState;
  load: SnapshotLoad;
  nonce: string;
  onBrowse: (target: ViewTarget) => void;
  onBack: () => void;
  onRetry: () => void;
}) {
  const t = useTranslations('defense.workspace');
  const { snapshot } = viewer;

  return (
    <section
      aria-label={t('label')}
      className="flex h-[34rem] flex-col border border-border bg-panel lg:h-[min(78vh,52rem)]"
    >
      <Announcer pointed={viewer.pointed} snapshot={snapshot} />
      {snapshot ? (
        snapshot.mode === 'code' ? (
          <CodePane
            snapshot={snapshot}
            viewer={viewer}
            nonce={nonce}
            onBrowse={onBrowse}
            onBack={onBack}
          />
        ) : (
          <EvidencePane snapshot={snapshot} viewer={viewer} onBrowse={onBrowse} onBack={onBack} />
        )
      ) : load === 'error' ? (
        <div className="space-y-3 p-5">
          <Notice tone="warn">{t('loadError')}</Notice>
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <div className="space-y-3 p-5" aria-busy="true">
          <p role="status" className="label-mono text-text-3">
            {load === 'loading' ? t('loading') : t('waiting')}
          </p>
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-72" />
        </div>
      )}
    </section>
  );
}

/** Aviso para lectores de pantalla en cada resaltado (seq cambia aunque el rango se repita). */
function Announcer({
  pointed,
  snapshot,
}: {
  pointed: Pointed | null;
  snapshot: DefenseSnapshot | null;
}) {
  const t = useTranslations('defense.workspace');
  let text = '';
  if (pointed?.kind === 'code') {
    text = t('announceCode', {
      file: pointed.path,
      lines: lineRangeLabel(pointed.startLine, pointed.endLine),
    });
  } else if (pointed?.kind === 'evidence') {
    const label =
      snapshot?.mode === 'evidence'
        ? (snapshot.items.find((i) => i.ref === pointed.ref)?.label ?? pointed.ref)
        : pointed.ref;
    text = t('announceEvidence', { section: label });
  }
  return (
    <p aria-live="polite" aria-atomic="true" className="sr-only" data-seq={pointed?.seq}>
      {text}
    </p>
  );
}

/** Barra de "el entrevistador señala aquí" o, si el candidato se fue a otra parte, "volver". */
function PointerBar({
  pointed,
  away,
  where,
  onBack,
}: {
  pointed: Pointed | null;
  away: boolean;
  where: string;
  onBack: () => void;
}) {
  const t = useTranslations('defense.workspace');
  if (!pointed) {
    return (
      <div className="flex min-h-11 items-center border-b border-border px-4">
        <MonoLabel className="text-text-3">{t('browseHint')}</MonoLabel>
      </div>
    );
  }
  return (
    <div
      className={cn(
        'flex min-h-11 flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5',
        away ? 'border-border bg-panel' : 'border-amber/40 bg-panel-raised',
      )}
    >
      <span className="flex min-w-0 items-center gap-3">
        <StatusChip
          tone="amber"
          live={!away}
          label={away ? t('pointingElsewhere') : t('pointingHere')}
        />
        <span className="truncate font-mono text-xs text-text-2">{where}</span>
      </span>
      {away ? (
        <Button size="sm" variant="outline" onClick={onBack}>
          {t('backToPointed')}
        </Button>
      ) : null}
    </div>
  );
}

function CodePane({
  snapshot,
  viewer,
  nonce,
  onBrowse,
  onBack,
}: {
  snapshot: Extract<DefenseSnapshot, { mode: 'code' }>;
  viewer: ViewerState;
  nonce: string;
  onBrowse: (target: ViewTarget) => void;
  onBack: () => void;
}) {
  const t = useTranslations('defense.workspace');
  const reducedMotion = usePrefersReducedMotion();
  const pointed = viewer.pointed?.kind === 'code' ? viewer.pointed : null;
  const path = viewer.view?.kind === 'file' ? viewer.view.path : snapshot.files[0]?.path;
  const file = snapshot.files.find((f) => f.path === path);
  const away = isAway(viewer);

  if (!file) {
    return <p className="p-5 text-sm text-text-3">{t('noFiles')}</p>;
  }
  const showing = pointed && pointed.path === file.path ? pointed : null;

  return (
    <>
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
        <MonoLabel>{t('codeTitle')}</MonoLabel>
        {snapshot.sha ? (
          <MonoLabel className="text-text-3">
            {t('sha', { sha: snapshot.sha.slice(0, 7) })}
          </MonoLabel>
        ) : null}
      </div>
      <TabStrip
        idPrefix={FILES_ID}
        label={t('files')}
        value={file.path}
        onChange={(value) => {
          onBrowse({ kind: 'file', path: value });
        }}
        items={snapshot.files.map((f) => ({
          value: f.path,
          label: pointed?.path === f.path ? `${baseName(f.path)} ◆` : baseName(f.path),
        }))}
      />
      <PointerBar
        pointed={pointed}
        away={away}
        where={
          pointed ? `${pointed.path}:${lineRangeLabel(pointed.startLine, pointed.endLine)}` : ''
        }
        onBack={onBack}
      />
      <div
        role="tabpanel"
        id={tabPanelId(FILES_ID, file.path)}
        aria-label={file.path}
        className="flex min-h-0 flex-1 flex-col"
      >
        <p className="truncate border-b border-border px-4 py-1 font-mono text-[0.6875rem] text-text-3">
          {file.path}
          {file.truncated ? ` · ${t('truncated')}` : ''}
        </p>
        <Suspense
          fallback={
            <div data-theme="dark" className="flex-1 space-y-2 bg-code p-4" aria-busy="true">
              <span className="sr-only">{t('loadingEditor')}</span>
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          }
        >
          <CodeView
            path={file.path}
            content={file.content}
            highlight={
              showing
                ? { startLine: showing.startLine, endLine: showing.endLine, seq: showing.seq }
                : null
            }
            nonce={nonce}
            reducedMotion={reducedMotion}
            label={t('editorLabel', { file: file.path })}
            className="flex-1"
          />
        </Suspense>
      </div>
    </>
  );
}

function EvidencePane({
  snapshot,
  viewer,
  onBrowse,
  onBack,
}: {
  snapshot: Extract<DefenseSnapshot, { mode: 'evidence' }>;
  viewer: ViewerState;
  onBrowse: (target: ViewTarget) => void;
  onBack: () => void;
}) {
  const t = useTranslations('defense.workspace');
  const reducedMotion = usePrefersReducedMotion();
  const pointed = viewer.pointed?.kind === 'evidence' ? viewer.pointed : null;
  const ref = viewer.view?.kind === 'item' ? viewer.view.ref : snapshot.items[0]?.ref;
  const item = snapshot.items.find((i) => i.ref === ref);
  const away = isAway(viewer);
  const isPointed = pointed !== null && item !== undefined && pointed.ref === item.ref;
  const bodyRef = useRef<HTMLDivElement>(null);
  const pointedLabel = pointed
    ? (snapshot.items.find((i) => i.ref === pointed.ref)?.label ?? pointed.ref)
    : '';

  // Lleva la sección señalada a la vista (sin desplazamiento suave con movimiento reducido).
  const seq = isPointed ? pointed.seq : null;
  useEffect(() => {
    if (seq === null) return;
    bodyRef.current?.scrollIntoView?.({
      block: 'nearest',
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  }, [seq, reducedMotion]);

  if (!item) {
    return <p className="p-5 text-sm text-text-3">{t('noItems')}</p>;
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
        <MonoLabel>{t('evidenceTitle')}</MonoLabel>
        <MonoLabel className="text-text-3">{t('sections', { n: snapshot.items.length })}</MonoLabel>
      </div>
      <TabStrip
        idPrefix={ITEMS_ID}
        label={t('sectionsLabel')}
        value={item.ref}
        onChange={(value) => {
          onBrowse({ kind: 'item', ref: value });
        }}
        items={snapshot.items.map((i) => ({
          value: i.ref,
          label: pointed?.ref === i.ref ? `${i.label || i.ref} ◆` : i.label || i.ref,
        }))}
      />
      <PointerBar pointed={pointed} away={away} where={pointedLabel} onBack={onBack} />
      <div
        role="tabpanel"
        id={tabPanelId(ITEMS_ID, item.ref)}
        aria-label={item.label || item.ref}
        data-theme="dark"
        className="min-h-0 flex-1 overflow-y-auto bg-code p-4"
      >
        <div
          ref={bodyRef}
          data-ref={item.ref}
          data-pointed={isPointed || undefined}
          className={cn(
            'relative overflow-hidden px-4 py-3',
            isPointed &&
              (reducedMotion
                ? 'hm-code-band'
                : `hm-code-band hm-code-band-sweep-${pointed.seq % 2 === 0 ? 'a' : 'b'}`),
          )}
        >
          <p className="mb-2 font-mono text-[0.6875rem] uppercase tracking-[0.12em] text-code-foreground/70">
            {item.label || item.ref}
          </p>
          {/* Texto de la entrega tal cual: React lo escapa, nunca se interpreta como HTML. */}
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-code-foreground/90">
            {item.text}
          </p>
        </div>
      </div>
    </>
  );
}
