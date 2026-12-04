import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { bandClass, clampRange, CodeView, loadLanguage } from './code-view';

afterEach(cleanup);

// jsdom no mide texto: CodeMirror pide rectángulos al medir en el siguiente cuadro.
beforeAll(() => {
  Range.prototype.getClientRects = () => Object.assign([], { item: () => null });
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

const source = [
  'const a = 1;',
  'const b = 2;',
  'const c = 3;',
  'const d = 4;',
  'const e = 5;',
].join('\n');

function pointedLines(container: HTMLElement): string[] {
  return [...container.querySelectorAll('.cm-line[data-hm-pointed]')].map((n) => n.textContent);
}

describe('CodeView', () => {
  // Debe ser el primer test del archivo: style-mod crea su <style> una sola vez por documento.
  it('renders the file as text, read-only, with the CSP nonce on its styles', () => {
    // El nonce tiene que estar en el <style> al insertarlo: si llega después, la CSP ya lo bloqueó.
    const insertedNonces: (string | null)[] = [];
    const original = Object.getOwnPropertyDescriptor(Node.prototype, 'insertBefore')?.value as (
      this: Node,
      node: Node,
      child: Node | null,
    ) => Node;
    const spy = vi.spyOn(Node.prototype, 'insertBefore').mockImplementation(function (
      this: Node,
      node,
      child,
    ) {
      if (node instanceof HTMLStyleElement) insertedNonces.push(node.getAttribute('nonce'));
      return original.call(this, node, child);
    });
    let container: HTMLElement;
    try {
      ({ container } = render(
        <CodeView
          path="src/app.ts"
          content={'<img src=x onerror="alert(1)">\n' + source}
          highlight={null}
          nonce="n0nce"
          reducedMotion={false}
          label="Code"
        />,
      ));
    } finally {
      spy.mockRestore();
    }
    expect(insertedNonces.length).toBeGreaterThan(0);
    expect(insertedNonces.every((n) => n === 'n0nce')).toBe(true);
    const content = container.querySelector('.cm-content');
    expect(content?.getAttribute('aria-readonly')).toBe('true');
    expect(content?.getAttribute('aria-label')).toBe('Code');
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');
    const styles = [...document.querySelectorAll('style')];
    expect(styles.length).toBeGreaterThan(0);
    expect(styles.every((s) => s.nonce === 'n0nce' || s.getAttribute('nonce') === 'n0nce')).toBe(
      true,
    );
  });

  it('bands the highlighted lines and sweeps unless motion is reduced', () => {
    const { container, rerender } = render(
      <CodeView
        path="src/app.ts"
        content={source}
        highlight={{ startLine: 2, endLine: 3, seq: 1 }}
        nonce="n"
        reducedMotion={false}
        label="Code"
      />,
    );
    expect(pointedLines(container)).toEqual(['const b = 2;', 'const c = 3;']);
    expect(container.querySelector('.hm-code-band-sweep-b')).not.toBeNull();

    rerender(
      <CodeView
        path="src/app.ts"
        content={source}
        highlight={{ startLine: 4, endLine: 99, seq: 2 }}
        nonce="n"
        reducedMotion
        label="Code"
      />,
    );
    expect(pointedLines(container)).toEqual(['const d = 4;', 'const e = 5;']);
    expect(container.querySelector('[class*="hm-code-band-sweep"]')).toBeNull();

    rerender(
      <CodeView
        path="src/app.ts"
        content={source}
        highlight={null}
        nonce="n"
        reducedMotion
        label="Code"
      />,
    );
    expect(pointedLines(container)).toEqual([]);
  });

  it('loads the language on demand and highlights syntax once it arrives', async () => {
    const { container } = render(
      <CodeView
        path="src/app.ts"
        content={source}
        highlight={null}
        nonce="n"
        reducedMotion
        label="Code"
      />,
    );
    await waitFor(() => {
      expect(container.querySelector('.tok-keyword')?.textContent).toBe('const');
    });
    expect(await loadLanguage('README.md')).toEqual([]);
    expect(await loadLanguage('data.json')).not.toEqual([]);
  });

  it('clamps ranges and builds band classes', () => {
    expect(clampRange(5, 0, 2)).toEqual({ from: 1, to: 2 });
    expect(clampRange(5, 9, 12)).toEqual({ from: 5, to: 5 });
    expect(clampRange(0, 1, 2)).toBeNull();
    expect(bandClass(null)).toBe('hm-code-band');
    expect(bandClass('a')).toBe('hm-code-band hm-code-band-sweep-a');
  });
});
