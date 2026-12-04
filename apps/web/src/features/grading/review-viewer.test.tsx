// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { codeGrade, HOSTILE, HOSTILE_IMG } from '@/test/grading-fixtures';
import { renderWithIntl } from '@/test/render';
import { CodeReviewViewer } from './review-viewer';

afterEach(cleanup);

function renderViewer(grade = codeGrade()) {
  return renderWithIntl(<CodeReviewViewer review={grade.review} diff={grade.diff} />);
}

const thread = (title: RegExp) => screen.getByRole('article', { name: title });
const position = () => screen.getByText(/^(Comment \d+ of \d+|\d+ comments?|No comments)$/);
const press = (key: string) => fireEvent.keyDown(window, { key });

describe('CodeReviewViewer', () => {
  it('anchors each thread right under its line in the selected file', () => {
    const { container } = renderViewer();
    // Abre en el primer archivo con comentarios (controller).
    expect(screen.getAllByText('src/orders/orders.controller.ts').length).toBeGreaterThan(0);
    const row = container.querySelector('[id$="-f0-L8"]');
    expect(row?.textContent).toContain('find(@Param("id") id: string) {');
    const bola = thread(/BOLA: no ownership check/);
    expect(row?.nextElementSibling?.contains(bola)).toBe(true);
    expect(within(bola).getByText('High')).toBeTruthy();
    expect(within(bola).getByText('Security')).toBeTruthy();
    expect(within(bola).getByText('Suggestion')).toBeTruthy();
    expect(within(bola).getByText('return this.service.findForOwner(id, user.id);')).toBeTruthy();
    // El otro hilo del archivo, en la línea 4.
    const row4 = container.querySelector('[id$="-f0-L4"]');
    expect(row4?.nextElementSibling?.contains(thread(/Name the route constant/))).toBe(true);
    // Los del service no se pintan hasta abrir ese archivo.
    expect(screen.queryByRole('article', { name: /Service reads the DB/ })).toBeNull();
    expect(screen.getByText('2 comments discarded (no evidence)')).toBeTruthy();
    const pr = screen.getByRole('link', { name: 'Open PR #7 on GitHub' });
    expect(pr.getAttribute('href')).toBe('https://github.com/acme/cand-repo/pull/7');
    expect(pr.getAttribute('rel')).toContain('noopener');
  });

  it('moves through comments with j and k across files', () => {
    renderViewer();
    expect(position().textContent).toBe('4 comments');

    press('j');
    expect(position().textContent).toBe('Comment 1 of 4');
    expect(document.activeElement).toBe(thread(/Name the route constant/));

    press('j');
    expect(document.activeElement).toBe(thread(/BOLA/));
    expect(thread(/BOLA/).getAttribute('data-active')).toBe('true');

    press('j');
    // Cambia de archivo: ahora se ve el service.
    expect(position().textContent).toBe('Comment 3 of 4');
    expect(document.activeElement).toBe(thread(/Service reads the DB/));
    expect(screen.queryByRole('article', { name: /BOLA/ })).toBeNull();

    press('k');
    expect(document.activeElement).toBe(thread(/BOLA/));
    press('k');
    press('k');
    // k desde el primero da la vuelta al último.
    expect(position().textContent).toBe('Comment 4 of 4');
    expect(document.activeElement).toBe(thread(/Nice small functions/));

    // Los botones hacen lo mismo y anuncian el atajo.
    const next = screen.getByRole('button', { name: /Next/ });
    expect(next.getAttribute('aria-keyshortcuts')).toBe('j');
    fireEvent.click(next);
    expect(position().textContent).toBe('Comment 1 of 4');
  });

  it('ignores j/k while typing', () => {
    renderWithIntl(
      <>
        <input aria-label="search" />
        <CodeReviewViewer review={codeGrade().review} diff={codeGrade().diff} />
      </>,
    );
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'search' }), { key: 'j' });
    expect(position().textContent).toBe('4 comments');
  });

  it('filters comments by severity', () => {
    renderViewer();
    const filter = screen.getByRole('group', { name: 'Filter by severity' });
    fireEvent.click(within(filter).getByRole('button', { name: 'High 1' }));
    expect(screen.queryByRole('article', { name: /BOLA/ })).toBeNull();
    expect(position().textContent).toBe('3 comments');
    fireEvent.click(within(filter).getByRole('button', { name: 'Low 1' }));
    fireEvent.click(within(filter).getByRole('button', { name: 'Medium 1' }));
    // Solo INFO: j salta directo al service.
    press('j');
    expect(position().textContent).toBe('Comment 1 of 1');
    expect(document.activeElement).toBe(thread(/Nice small functions/));
    // La cuenta del árbol sigue al filtro.
    const tree = screen.getByRole('navigation', { name: 'Changed files' });
    const controller = within(tree).getByRole('button', { name: /orders\.controller\.ts/ });
    expect(controller.textContent).not.toMatch(/comment/);
  });

  it('jumps from rubric evidence to the anchored line', () => {
    const { container } = renderViewer();
    const dims = screen.getByRole('region', { name: 'Rubric dimensions' });
    expect(within(dims).getByRole('img', { name: 'Security: level 2 of 4' })).toBeTruthy();
    expect(within(dims).getByRole('img', { name: 'Architecture: no evidence' })).toBeTruthy();
    fireEvent.click(
      within(dims).getByRole('button', { name: /src\/orders\/orders\.service\.ts:7/ }),
    );
    const row = container.querySelector('[id$="-f1-L7"]');
    expect(row?.getAttribute('data-highlighted')).toBe('true');
    expect(document.activeElement).toBe(row);
    expect(within(dims).getByText('aaaaaaa')).toBeTruthy();
    expect(within(dims).getByText('[HU-2][AC-1] returns 404 for another tenant')).toBeTruthy();
  });

  it('renders hostile candidate and AI text inert', () => {
    const { container } = renderViewer();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(`// ${HOSTILE}`)).toBeTruthy();
    expect(
      within(thread(/BOLA/)).getByText(
        new RegExp(HOSTILE_IMG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      ),
    ).toBeTruthy();
    expect((window as { __pwned?: boolean }).__pwned).toBeUndefined();
  });

  it('pages large files and expands to reach a comment', () => {
    const grade = codeGrade();
    const big = grade.diff!.files[1]!;
    const lines = Array.from({ length: 450 }, (_, i) => ({
      kind: 'add' as const,
      oldLine: null,
      newLine: i + 1,
      text: `row ${i + 1}`,
    }));
    const diff = {
      ...grade.diff!,
      files: [{ ...big, additions: 450, hunks: [{ ...big.hunks[0]!, newLines: 450, lines }] }],
    };
    const review = {
      ...grade.review!,
      comments: [{ ...grade.review!.comments[1]!, line: 420 }],
    };
    renderWithIntl(<CodeReviewViewer review={review} diff={diff} />);
    expect(screen.queryByText('row 300')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show 200 more lines (251 left)' })).toBeTruthy();
    press('j');
    expect(screen.getByText('row 420')).toBeTruthy();
    expect(document.activeElement).toBe(thread(/Service reads the DB/));
  });
});
