import { Fragment, type ReactNode } from 'react';
import { cn } from '../cn';

/**
 * Markdown de solo lectura para textos generados (README de un reto). Subconjunto deliberado:
 * títulos, párrafos, listas, tablas, bloques de código, `código` y **negrita**. Todo se pinta como
 * nodos de React (texto escapado): nunca HTML crudo, sin enlaces ni imágenes.
 */
export type MarkdownBlock =
  | { readonly type: 'heading'; readonly level: number; readonly text: string }
  | { readonly type: 'paragraph'; readonly text: string }
  | { readonly type: 'list'; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly type: 'code'; readonly text: string }
  | {
      readonly type: 'table';
      readonly header: readonly string[];
      readonly rows: readonly (readonly string[])[];
    };

const tableCells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());

const isTableDivider = (line: string): boolean =>
  /^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.includes('-');
const listItem = (line: string): { ordered: boolean; text: string } | null => {
  const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
  if (bullet) return { ordered: false, text: bullet[1] ?? '' };
  const numbered = /^\s*\d{1,3}[.)]\s+(.*)$/.exec(line);
  return numbered ? { ordered: true, text: numbered[1] ?? '' } : null;
};

/** Separa el texto en bloques. Lineal en el largo del texto. */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') {
      i++;
      continue;
    }
    if (line.trimStart().startsWith('```')) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? '').trimStart().startsWith('```')) {
        body.push(lines[i] ?? '');
        i++;
      }
      i++;
      blocks.push({ type: 'code', text: body.join('\n') });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: (heading[1] ?? '#').length, text: heading[2] ?? '' });
      i++;
      continue;
    }
    if (line.trimStart().startsWith('|') && isTableDivider(lines[i + 1] ?? '')) {
      const header = tableCells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? '').trimStart().startsWith('|')) {
        rows.push(tableCells(lines[i] ?? ''));
        i++;
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    }
    const first = listItem(line);
    if (first) {
      const items: string[] = [];
      while (i < lines.length) {
        const item = listItem(lines[i] ?? '');
        if (!item || item.ordered !== first.ordered) break;
        items.push(item.text);
        i++;
      }
      blocks.push({ type: 'list', ordered: first.ordered, items });
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length) {
      const next = lines[i] ?? '';
      if (
        next.trim() === '' ||
        next.trimStart().startsWith('```') ||
        /^#{1,6}\s/.test(next) ||
        next.trimStart().startsWith('|') ||
        listItem(next)
      ) {
        break;
      }
      paragraph.push(next.trim());
      i++;
    }
    if (paragraph.length === 0) {
      // Línea que empieza con "|" sin ser tabla: se trata como texto para no quedarse sin avanzar.
      paragraph.push(line.trim());
      i++;
    }
    blocks.push({ type: 'paragraph', text: paragraph.join(' ') });
  }
  return blocks;
}

/** `código`, **negrita** y <br> (solo como salto de línea); el resto es texto plano. */
function inline(text: string): ReactNode {
  const parts = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|<br\s*\/?>)/g);
  return parts.map((part, index) => {
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={index}
          className="border border-border bg-inset px-1 py-0.5 font-mono text-[0.85em] text-amber-text"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={index} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (/^<br\s*\/?>$/.test(part)) return <br key={index} />;
    return <Fragment key={index}>{part}</Fragment>;
  });
}

export interface MarkdownViewProps {
  readonly source: string;
  readonly className?: string | undefined;
}

export function MarkdownView({ source, className }: MarkdownViewProps) {
  const blocks = parseMarkdown(source);
  return (
    <div className={cn('space-y-3 text-sm leading-relaxed text-text-2', className)}>
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'heading':
            return block.level <= 1 ? (
              <p
                key={index}
                role="heading"
                aria-level={4}
                className="font-condensed text-xl font-semibold text-foreground"
              >
                {inline(block.text)}
              </p>
            ) : (
              <p
                key={index}
                role="heading"
                aria-level={5}
                className="label-mono border-b border-border pb-1 pt-2 text-amber-text"
              >
                {inline(block.text)}
              </p>
            );
          case 'paragraph':
            return <p key={index}>{inline(block.text)}</p>;
          case 'list': {
            const List = block.ordered ? 'ol' : 'ul';
            return (
              <List
                key={index}
                className={cn(
                  'space-y-1 pl-5',
                  block.ordered ? 'list-decimal' : 'list-disc',
                  'marker:text-amber-text',
                )}
              >
                {block.items.map((item, i) => (
                  <li key={i}>{inline(item)}</li>
                ))}
              </List>
            );
          }
          case 'code':
            return (
              <pre
                key={index}
                className="overflow-x-auto border border-border bg-inset p-3 font-mono text-xs text-inset-foreground"
              >
                {block.text}
              </pre>
            );
          case 'table':
            return (
              <div key={index} className="overflow-x-auto border border-border">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-inset">
                      {block.header.map((cell, i) => (
                        <th key={i} scope="col" className="label-mono px-3 py-2 text-text-3">
                          {inline(cell)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {block.rows.map((row, r) => (
                      <tr key={r}>
                        {row.map((cell, c) => (
                          <td key={c} className="px-3 py-2 align-top">
                            {inline(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
        }
      })}
    </div>
  );
}
