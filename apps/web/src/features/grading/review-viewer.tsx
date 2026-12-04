'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { DiffFile, GradeDiff, ReviewPart, ReviewSeverity } from '@hiremind/shared';
import {
  Button,
  cn,
  DiffHunkHeader,
  usePrefersReducedMotion,
  DiffLineRow,
  Kbd,
  LevelScale,
  Notice,
  QuoteChip,
  SeverityChip,
  Tag,
  ToggleChips,
} from '@hiremind/ui';
import { shortSha } from '@/lib/challenge/challenge';
import {
  buildFileTree,
  DIFF_PAGE_ROWS,
  diffRows,
  filterBySeverity,
  placeComments,
  REVIEW_SEVERITIES,
  reviewSeverityLevel,
  rowsToShowLine,
  safePullRequestUrl,
  stepIndex,
  type FileTreeNode,
  type PlacedComment,
} from '@/lib/grading/grading';

/** No robar j/k mientras se escribe ni con un diálogo abierto. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Code review con IA como un PR: árbol de archivos, diff unificado con números de línea, hilos
 * anclados a la línea (severidad, título, cuerpo y sugerencia), filtro por severidad y j/k para
 * ir al siguiente o anterior comentario. Un archivo a la vez y paginado por bloques de filas.
 * Todo el texto (código, comentarios, sugerencias) se pinta como texto.
 */
export function CodeReviewViewer({
  review,
  diff,
  focusComment,
}: {
  review: ReviewPart | null;
  diff: GradeDiff | null;
  /** Evidencia del informe: lleva a este comentario (nonce nuevo = volver a ir). */
  focusComment?: { id: string; nonce: number } | null;
}) {
  const t = useTranslations('grade.review');
  const ts = useTranslations('grade.severity');
  const td = useTranslations('grade.dimension');
  const prefix = useId();
  const reduce = usePrefersReducedMotion();
  const files = useMemo(() => diff?.files ?? [], [diff]);
  const placed = useMemo(() => placeComments(review?.comments ?? [], files), [review, files]);

  const [severities, setSeverities] = useState<ReviewSeverity[]>([...REVIEW_SEVERITIES]);
  const visible = useMemo(() => filterBySeverity(placed, severities), [placed, severities]);
  const [selectedFile, setSelectedFile] = useState(() => {
    const first = placed.find((c) => c.fileIndex >= 0);
    return first ? first.fileIndex : 0;
  });
  const [activeId, setActiveId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<{ file: number; line: number } | null>(null);
  const [shown, setShown] = useState<Record<number, number>>({});
  const [scrollTarget, setScrollTarget] = useState<string | null>(null);

  const rowsByFile = useMemo(() => files.map(diffRows), [files]);
  const lineDomId = useCallback(
    (file: number, line: number) => `${prefix}-f${file}-L${line}`,
    [prefix],
  );
  const commentDomId = useCallback((id: string) => `${prefix}-c-${id}`, [prefix]);

  const ensureLine = useCallback(
    (file: number, line: number) => {
      const rows = rowsByFile[file];
      if (!rows) return;
      setShown((prev) => ({
        ...prev,
        [file]: rowsToShowLine(rows, line, prev[file] ?? DIFF_PAGE_ROWS),
      }));
    },
    [rowsByFile],
  );

  const goToComment = useCallback(
    (comment: PlacedComment) => {
      setActiveId(comment.id);
      if (comment.fileIndex >= 0) {
        setSelectedFile(comment.fileIndex);
        ensureLine(comment.fileIndex, comment.line);
        setHighlight(comment.anchored ? { file: comment.fileIndex, line: comment.line } : null);
      }
      setScrollTarget(commentDomId(comment.id));
    },
    [ensureLine, commentDomId],
  );

  const goToLine = useCallback(
    (path: string, line: number) => {
      const file = files.findIndex((f) => f.path === path);
      if (file < 0) return;
      setSelectedFile(file);
      ensureLine(file, line);
      setHighlight({ file, line });
      setScrollTarget(lineDomId(file, line));
    },
    [files, ensureLine, lineDomId],
  );

  // Desde el informe: muestra todas las severidades (el filtro podría ocultarlo) y va al comentario.
  const handledFocus = useRef(0);
  useEffect(() => {
    if (!focusComment || handledFocus.current === focusComment.nonce) return;
    handledFocus.current = focusComment.nonce;
    const comment = placed.find((c) => c.id === focusComment.id);
    if (!comment) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- navegación pedida desde fuera, una vez por nonce
    setSeverities([...REVIEW_SEVERITIES]);
    goToComment(comment);
  }, [focusComment, placed, goToComment]);

  const activeIndex = visible.findIndex((c) => c.id === activeId);
  const move = useCallback(
    (delta: 1 | -1) => {
      const next = stepIndex(activeIndex < 0 ? null : activeIndex, visible.length, delta);
      const comment = next === null ? undefined : visible[next];
      if (comment) goToComment(comment);
    },
    [activeIndex, visible, goToComment],
  );

  // j / k globales mientras el visor está montado.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      if (isTypingTarget(event.target)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (event.key === 'j') {
        event.preventDefault();
        move(1);
      } else if (event.key === 'k') {
        event.preventDefault();
        move(-1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [move]);

  // Tras pintar el destino: desplazar y mover el foco (sin animación con movimiento reducido).
  useEffect(() => {
    if (!scrollTarget) return;
    const el = document.getElementById(scrollTarget);
    if (el) {
      if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
      }
      el.focus({ preventScroll: true });
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- consumir el destino una sola vez tras el render
    setScrollTarget(null);
  }, [scrollTarget, reduce]);

  const counts = useMemo(() => {
    const map = new Map<ReviewSeverity, number>();
    for (const c of placed) map.set(c.severity, (map.get(c.severity) ?? 0) + 1);
    return map;
  }, [placed]);
  const perFile = useMemo(() => {
    const map = new Map<number, number>();
    for (const c of visible)
      if (c.fileIndex >= 0) map.set(c.fileIndex, (map.get(c.fileIndex) ?? 0) + 1);
    return map;
  }, [visible]);
  const tree = useMemo(() => buildFileTree(files), [files]);
  const outside = visible.filter((c) => c.fileIndex < 0);
  const prUrl = review?.pullRequest ? safePullRequestUrl(review.pullRequest.url) : null;
  const file = files[selectedFile];

  return (
    <div className="space-y-6">
      {review ? (
        <div className="space-y-3">
          {review.status !== 'ok' ? (
            <Notice tone="warn">
              {t('aiSkipped')}
              {review.errorCode ? (
                <span className="ml-2 font-mono text-xs">{review.errorCode}</span>
              ) : null}
            </Notice>
          ) : null}
          {review.summary ? (
            <p className="max-w-prose text-pretty text-sm leading-relaxed text-text-2">
              {review.summary}
            </p>
          ) : null}
          <p className="flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-[0.6875rem] text-text-3">
            <span>{t('discarded', { n: review.discarded })}</span>
            {review.promptRef ? <span>{review.promptRef}</span> : null}
            {review.model ? <span>{review.model}</span> : null}
            {prUrl && review.pullRequest ? (
              <a
                href={prUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-amber-text underline underline-offset-2"
              >
                {t('pullRequest', { n: review.pullRequest.number })}
              </a>
            ) : null}
          </p>
        </div>
      ) : (
        <Notice tone="info">{t('noReview')}</Notice>
      )}

      {review && review.dimensions.length > 0 ? (
        <section aria-labelledby={`${prefix}-dims`} className="space-y-3">
          <h4 id={`${prefix}-dims`} className="label-mono text-text-3">
            {t('dimensions')}
          </h4>
          <ul className="divide-y divide-border border border-border bg-panel">
            {review.dimensions.map((d) => (
              <li
                key={d.key}
                className="grid grid-cols-1 gap-x-6 gap-y-2 px-4 py-3 md:grid-cols-[12rem_minmax(0,1fr)]"
              >
                <div className="space-y-2">
                  <p className="font-medium">{td(d.key)}</p>
                  <LevelScale
                    level={d.level}
                    label={
                      d.level === null
                        ? t('levelNone', { name: td(d.key) })
                        : t('levelLabel', { name: td(d.key), level: d.level })
                    }
                    emptyText={t('noEvidence')}
                  />
                </div>
                <div className="min-w-0 space-y-2">
                  <p className="text-sm text-text-2">{d.rationale}</p>
                  {d.evidence.length > 0 ? (
                    <ul aria-label={t('evidence')} className="flex flex-wrap gap-2">
                      {d.evidence.map((e, i) => (
                        <li key={i} className="max-w-full">
                          {e.kind === 'code' ? (
                            <QuoteChip
                              source={`${e.path}:${e.line}`}
                              quote={e.quote}
                              onSelect={
                                files.some((f) => f.path === e.path)
                                  ? () => {
                                      goToLine(e.path, e.line);
                                    }
                                  : undefined
                              }
                              actionLabel={t('goToLine')}
                            />
                          ) : e.kind === 'commit' ? (
                            <QuoteChip source={shortSha(e.sha)} quote={e.quote} />
                          ) : (
                            <span className="inline-flex max-w-full items-baseline gap-2 border border-border bg-inset px-2 py-1 font-mono text-xs text-text-2">
                              <span className="text-candidate">{t('testEvidence')}</span>
                              <span className="truncate">{e.name}</span>
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {diff === null ? (
        <p className="border border-dashed border-border px-4 py-5 text-sm text-text-3">
          {t('noDiff')}
        </p>
      ) : (
        <section aria-labelledby={`${prefix}-diff`} className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-1">
              <h4 id={`${prefix}-diff`} className="label-mono text-text-3">
                {t('diff')}
              </h4>
              <p className="font-mono text-[0.6875rem] text-text-3">
                {shortSha(diff.baseSha)}..{shortSha(diff.headSha)} ·{' '}
                {t('files', { n: files.length })}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <ToggleChips
                label={t('filter')}
                options={REVIEW_SEVERITIES.map((s) => ({
                  value: s,
                  label: `${ts(s)} ${counts.get(s) ?? 0}`,
                }))}
                values={severities}
                onChange={(values) => {
                  setSeverities(values as ReviewSeverity[]);
                  setActiveId(null);
                }}
              />
              <span className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    move(-1);
                  }}
                  disabled={visible.length === 0}
                  aria-keyshortcuts="k"
                >
                  <Kbd aria-hidden>k</Kbd>
                  {t('previous')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    move(1);
                  }}
                  disabled={visible.length === 0}
                  aria-keyshortcuts="j"
                >
                  {t('next')}
                  <Kbd aria-hidden>j</Kbd>
                </Button>
              </span>
              <span aria-live="polite" className="font-mono text-xs tabular-nums text-text-2">
                {visible.length === 0
                  ? t('noComments')
                  : activeIndex >= 0
                    ? t('position', { n: activeIndex + 1, total: visible.length })
                    : t('count', { n: visible.length })}
              </span>
            </div>
          </div>

          {diff.truncated || review?.inputTruncated ? (
            <Notice tone="warn">{t('truncated')}</Notice>
          ) : null}

          <div className="grid grid-cols-1 gap-px border border-border bg-border lg:grid-cols-[15rem_minmax(0,1fr)]">
            <nav aria-label={t('fileTree')} className="max-h-[70vh] overflow-y-auto bg-panel py-2">
              <Tree
                nodes={tree}
                files={files}
                selected={selectedFile}
                counts={perFile}
                onSelect={(i) => {
                  setSelectedFile(i);
                  setHighlight(null);
                }}
                commentsLabel={(n) => t('fileComments', { n })}
              />
              {diff.omitted.length > 0 ? (
                <details className="mt-2 border-t border-border px-3 pt-2">
                  <summary className="cursor-pointer font-mono text-[0.6875rem] text-text-3">
                    {t('omitted', { n: diff.omitted.length })}
                  </summary>
                  <ul className="mt-1 space-y-1 font-mono text-[0.6875rem] text-text-3">
                    {diff.omitted.map((o) => (
                      <li key={o.path} className="truncate" title={o.path}>
                        {o.path} · {t(`omitReason.${o.reason}`)}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </nav>

            <div data-theme="dark" className="min-w-0 bg-code text-code-foreground">
              {file ? (
                <FileDiff
                  key={selectedFile}
                  file={file}
                  fileIndex={selectedFile}
                  rows={rowsByFile[selectedFile] ?? []}
                  shown={shown[selectedFile] ?? DIFF_PAGE_ROWS}
                  onShowMore={() => {
                    setShown((prev) => ({
                      ...prev,
                      [selectedFile]: (prev[selectedFile] ?? DIFF_PAGE_ROWS) + DIFF_PAGE_ROWS,
                    }));
                  }}
                  comments={visible.filter((c) => c.fileIndex === selectedFile)}
                  activeId={activeId}
                  highlightLine={highlight?.file === selectedFile ? highlight.line : null}
                  lineDomId={lineDomId}
                  commentDomId={commentDomId}
                  onActivate={goToComment}
                />
              ) : (
                <p className="px-4 py-6 text-sm text-code-foreground/60">{t('emptyDiff')}</p>
              )}
            </div>
          </div>

          {outside.length > 0 ? (
            <section aria-label={t('outside')} className="space-y-2">
              <p className="label-mono text-text-3">{t('outside')}</p>
              {outside.map((c) => (
                <CommentThread
                  key={c.id}
                  comment={c}
                  id={commentDomId(c.id)}
                  active={c.id === activeId}
                  onActivate={() => {
                    goToComment(c);
                  }}
                  showLocation
                />
              ))}
            </section>
          ) : null}
        </section>
      )}
    </div>
  );
}

function Tree({
  nodes,
  files,
  selected,
  counts,
  onSelect,
  commentsLabel,
  depth = 0,
}: {
  nodes: readonly FileTreeNode[];
  files: readonly DiffFile[];
  selected: number;
  counts: Map<number, number>;
  onSelect: (index: number) => void;
  commentsLabel: (n: number) => string;
  depth?: number;
}) {
  return (
    <ul className={cn(depth > 0 && 'ml-3 border-l border-border')}>
      {nodes.map((node) => {
        if (node.fileIndex === null) {
          return (
            <li key={`d:${node.path}`}>
              <p
                className="truncate px-3 py-1 font-mono text-[0.6875rem] text-text-3"
                title={node.path}
              >
                {node.name}/
              </p>
              <Tree
                nodes={node.children}
                files={files}
                selected={selected}
                counts={counts}
                onSelect={onSelect}
                commentsLabel={commentsLabel}
                depth={depth + 1}
              />
            </li>
          );
        }
        const index = node.fileIndex;
        const file = files[index];
        const n = counts.get(index) ?? 0;
        const isSelected = index === selected;
        return (
          <li key={`f:${node.path}`}>
            <button
              type="button"
              aria-current={isSelected ? 'true' : undefined}
              onClick={() => {
                onSelect(index);
              }}
              title={node.path}
              className={cn(
                'flex w-full items-center gap-2 px-3 py-1 text-left font-mono text-xs transition-colors duration-150',
                isSelected
                  ? 'bg-amber/10 text-foreground shadow-[inset_2px_0_0_var(--ring)]'
                  : 'text-text-2 hover:bg-panel-raised hover:text-foreground',
              )}
            >
              <span className="min-w-0 flex-1 truncate">{node.name}</span>
              {n > 0 ? (
                <span className="border border-amber/60 px-1 text-[0.625rem] tabular-nums text-amber-text">
                  {n}
                  <span className="sr-only"> {commentsLabel(n)}</span>
                </span>
              ) : null}
              {file ? (
                <span className="shrink-0 text-[0.625rem] tabular-nums">
                  <span className="text-pass">+{file.additions}</span>{' '}
                  <span className="text-fail">−{file.deletions}</span>
                </span>
              ) : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function FileDiff({
  file,
  fileIndex,
  rows,
  shown,
  onShowMore,
  comments,
  activeId,
  highlightLine,
  lineDomId,
  commentDomId,
  onActivate,
}: {
  file: DiffFile;
  fileIndex: number;
  rows: ReturnType<typeof diffRows>;
  shown: number;
  onShowMore: () => void;
  comments: readonly PlacedComment[];
  activeId: string | null;
  highlightLine: number | null;
  lineDomId: (file: number, line: number) => string;
  commentDomId: (id: string) => string;
  onActivate: (comment: PlacedComment) => void;
}) {
  const t = useTranslations('grade.review');
  const byLine = useMemo(() => {
    const map = new Map<number, PlacedComment[]>();
    for (const c of comments) {
      if (!c.anchored) continue;
      map.set(c.line, [...(map.get(c.line) ?? []), c]);
    }
    return map;
  }, [comments]);
  const loose = comments.filter((c) => !c.anchored);
  const visibleRows = rows.slice(0, shown);
  const remaining = rows.length - visibleRows.length;

  return (
    <div>
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-code-foreground/15 bg-code px-4 py-2">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-code-foreground">
          {file.previousPath && file.previousPath !== file.path
            ? `${file.previousPath} → ${file.path}`
            : file.path}
        </span>
        <Tag>{t(`fileStatus.${file.status}`)}</Tag>
        {file.truncated ? <Tag tone="amber">{t('fileTruncated')}</Tag> : null}
        <span className="font-mono text-[0.6875rem] tabular-nums">
          <span className="text-pass">+{file.additions}</span>{' '}
          <span className="text-fail">−{file.deletions}</span>
        </span>
      </div>
      {loose.length > 0 ? (
        <div className="space-y-2 border-b border-code-foreground/10 p-3">
          <p className="font-mono text-[0.6875rem] text-code-foreground/60">{t('unanchored')}</p>
          {loose.map((c) => (
            <CommentThread
              key={c.id}
              comment={c}
              id={commentDomId(c.id)}
              active={c.id === activeId}
              onActivate={() => {
                onActivate(c);
              }}
              showLocation
            />
          ))}
        </div>
      ) : null}
      <div
        role="region"
        aria-label={t('fileRegion', { path: file.path })}
        tabIndex={0}
        className="overflow-x-auto focus-visible:outline-offset-[-2px]"
      >
        <div className="min-w-max">
          {visibleRows.map((row) => {
            if (row.kind === 'hunk') return <DiffHunkHeader key={row.key} header={row.header} />;
            const { line } = row;
            const threads =
              line.kind !== 'del' && line.newLine !== null ? byLine.get(line.newLine) : undefined;
            return (
              <div key={row.key}>
                <DiffLineRow
                  kind={line.kind}
                  oldLine={line.oldLine}
                  newLine={line.newLine}
                  text={line.text}
                  id={
                    line.kind !== 'del' && line.newLine !== null
                      ? lineDomId(fileIndex, line.newLine)
                      : undefined
                  }
                  highlighted={
                    line.kind !== 'del' && highlightLine !== null && line.newLine === highlightLine
                  }
                  kindLabel={line.kind === 'context' ? undefined : t(`lineKind.${line.kind}`)}
                  marker={
                    threads ? (
                      <span aria-hidden className="text-amber-text">
                        ●
                      </span>
                    ) : undefined
                  }
                />
                {threads ? (
                  <div className="space-y-2 border-y border-code-foreground/10 bg-panel px-3 py-3 text-foreground sm:pl-28">
                    {threads.map((c) => (
                      <CommentThread
                        key={c.id}
                        comment={c}
                        id={commentDomId(c.id)}
                        active={c.id === activeId}
                        onActivate={() => {
                          onActivate(c);
                        }}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
      {remaining > 0 ? (
        <div className="border-t border-code-foreground/15 px-4 py-2">
          <Button variant="ghost" size="sm" onClick={onShowMore}>
            {t('showMore', { n: Math.min(DIFF_PAGE_ROWS, remaining), remaining })}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function CommentThread({
  comment,
  id,
  active,
  onActivate,
  showLocation = false,
}: {
  comment: PlacedComment;
  id: string;
  active: boolean;
  onActivate: () => void;
  showLocation?: boolean;
}) {
  const t = useTranslations('grade.review');
  const ts = useTranslations('grade.severity');
  const td = useTranslations('grade.dimension');
  return (
    <article
      id={id}
      tabIndex={-1}
      aria-label={t('commentLabel', {
        severity: ts(comment.severity),
        title: comment.title,
        path: comment.path,
        line: comment.line,
      })}
      data-active={active || undefined}
      onFocus={(event) => {
        if (event.target === event.currentTarget && !active) onActivate();
      }}
      className={cn(
        'scroll-mt-24 border bg-panel-raised text-sm transition-colors duration-150 focus-visible:outline-offset-0',
        active ? 'border-amber' : 'border-border',
      )}
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <SeverityChip level={reviewSeverityLevel(comment.severity)} label={ts(comment.severity)} />
        <Tag>{td(comment.dimension)}</Tag>
        <h5 className="min-w-0 flex-1 font-medium">{comment.title}</h5>
        {showLocation ? (
          <span className="font-mono text-[0.6875rem] text-text-3">
            {comment.path}:{comment.line}
          </span>
        ) : null}
        {comment.postedToPr ? <Tag tone="candidate">{t('posted')}</Tag> : null}
      </header>
      <div className="space-y-2 px-3 py-2.5">
        <p className="whitespace-pre-wrap break-words leading-relaxed text-text-2">
          {comment.body}
        </p>
        {comment.suggestion ? (
          <figure className="border border-pass/40">
            <figcaption className="label-mono border-b border-pass/30 bg-pass/10 px-2 py-1 text-pass">
              {t('suggestion')}
            </figcaption>
            <pre
              data-theme="dark"
              className="overflow-x-auto bg-code px-3 py-2 font-mono text-[0.75rem] leading-5 text-code-foreground/90"
            >
              {comment.suggestion}
            </pre>
          </figure>
        ) : null}
      </div>
    </article>
  );
}
