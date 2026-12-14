import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarkdownView, parseMarkdown } from './markdown-view';

describe('parseMarkdown', () => {
  it('splits headings, paragraphs, lists, tables and code fences', () => {
    const blocks = parseMarkdown(
      [
        '# Reto',
        '',
        'Texto en',
        'dos líneas.',
        '',
        '- uno',
        '- dos',
        '',
        '| Método | Ruta |',
        '| --- | --- |',
        '| GET | `/api/leads` |',
        '',
        '```',
        'npm ci',
        '```',
      ].join('\n'),
    );
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'list', 'table', 'code']);
    expect(blocks[1]).toEqual({ type: 'paragraph', text: 'Texto en dos líneas.' });
    expect(blocks[3]).toMatchObject({
      header: ['Método', 'Ruta'],
      rows: [['GET', '`/api/leads`']],
    });
  });

  it('never loops on a stray pipe line and renders markup as text, not HTML', () => {
    expect(parseMarkdown('| suelto')).toEqual([{ type: 'paragraph', text: '| suelto' }]);
    render(<MarkdownView source={'Hola <script>alert(1)</script> **fuerte** y `código`'} />);
    expect(document.querySelector('script')).toBeNull();
    expect(screen.getByText('fuerte').tagName).toBe('STRONG');
    expect(screen.getByText('código').tagName).toBe('CODE');
  });
});
