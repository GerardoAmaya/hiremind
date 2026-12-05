// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Page } from '@hiremind/shared';
import { DataTable } from '@hiremind/ui';
import { renderWithIntl } from '@/test/render';
import { ListLoadMore } from './list-load-more';
import { useCursorList } from './use-cursor-list';

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

afterEach(cleanup);

type Row = { id: string; name: string };
const rows = (from: number, n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `r${String(from + i)}`,
    name: `Row ${String(from + i)}`,
  }));

function List({ load }: { load: (filter: string, cursor?: string) => Promise<Page<Row>> }) {
  const [filter, setFilter] = useState('a');
  const list = useCursorList(`test:${filter}`, (cursor) => load(filter, cursor));
  return (
    <div>
      <button type="button" onClick={() => setFilter('b')}>
        filter b
      </button>
      {list.resource.status === 'ready' ? (
        <>
          <DataTable<Row>
            caption="Rows"
            rows={list.items}
            rowKey={(r) => r.id}
            loadingRows={list.loadingMore ? 2 : 0}
            columns={[{ id: 'name', header: 'Name', rowHeader: true, cell: (r) => r.name }]}
          />
          <ListLoadMore list={list} />
        </>
      ) : (
        <p>{list.resource.status}</p>
      )}
    </div>
  );
}

describe('useCursorList + ListLoadMore', () => {
  it('appends the next page, announces it and focuses the first new row', async () => {
    const load = vi.fn((_filter: string, cursor?: string) =>
      Promise.resolve(
        cursor === undefined
          ? { items: rows(0, 2), nextCursor: 'c1' }
          : { items: rows(2, 1), nextCursor: null },
      ),
    );
    renderWithIntl(<List load={load} />);
    expect(await screen.findByText('Row 0')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('2 loaded · more available');
    fireEvent.click(screen.getByRole('button', { name: /Load more/ }));
    expect(await screen.findByText('Row 2')).toBeTruthy();
    expect(load).toHaveBeenLastCalledWith('a', 'c1');
    await waitFor(() => {
      expect(document.activeElement?.getAttribute('data-row-key')).toBe('r2');
    });
    expect(screen.getByRole('status').textContent).toMatch(/All 3 loaded/);
    expect(screen.queryByRole('button', { name: /Load more/ })).toBeNull();
  });

  it('drops the cursor when the filters change', async () => {
    const load = vi.fn((filter: string, cursor?: string) =>
      Promise.resolve({
        items: rows(filter === 'a' ? 0 : 10, 1),
        nextCursor: cursor === undefined ? `${filter}1` : null,
      }),
    );
    renderWithIntl(<List load={load} />);
    expect(await screen.findByText('Row 0')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'filter b' }));
    expect(await screen.findByText('Row 10')).toBeTruthy();
    expect(screen.queryByText('Row 0')).toBeNull();
    expect(load).toHaveBeenLastCalledWith('b', undefined);
  });

  it('keeps the loaded rows and offers a retry when the next page fails', async () => {
    let fail = true;
    const load = vi.fn((_filter: string, cursor?: string) => {
      if (cursor === undefined) return Promise.resolve({ items: rows(0, 1), nextCursor: 'c1' });
      if (fail) return Promise.reject(new Error('network'));
      return Promise.resolve({ items: rows(1, 1), nextCursor: null });
    });
    renderWithIntl(<List load={load} />);
    fireEvent.click(await screen.findByRole('button', { name: /Load more/ }));
    expect(await screen.findByText('Could not load the next page.')).toBeTruthy();
    expect(screen.getByText('Row 0')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Row 1')).toBeTruthy();
  });

  it('keeps keyboard focus on the button when the next page fails (it turns into Retry)', async () => {
    const load = vi.fn((_filter: string, cursor?: string) =>
      cursor === undefined
        ? Promise.resolve({ items: rows(0, 1), nextCursor: 'c1' })
        : Promise.reject(new Error('network')),
    );
    renderWithIntl(<List load={load} />);
    const button = await screen.findByRole('button', { name: /Load more/ });
    button.focus();
    fireEvent.click(button);
    expect(await screen.findByText('Could not load the next page.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Retry' }));
  });

  it('a silent refresh that cancels an in-flight "load more" does not leave it stuck', async () => {
    function Refreshable({
      load,
    }: {
      load: (cursor?: string, signal?: AbortSignal) => Promise<Page<Row>>;
    }) {
      const list = useCursorList('refresh', (cursor, signal) => load(cursor, signal));
      return list.resource.status === 'ready' ? (
        <>
          <button type="button" onClick={list.refresh}>
            refresh
          </button>
          <p>{list.items.map((r) => r.name).join(',')}</p>
          <ListLoadMore list={list} />
        </>
      ) : null;
    }
    let firstLoads = 0;
    const load = vi.fn((cursor?: string, signal?: AbortSignal) => {
      if (cursor === undefined) {
        firstLoads += 1;
        return Promise.resolve({ items: rows(0, 1), nextCursor: 'c1' });
      }
      // "Cargar más" cuelga hasta que lo cancelan.
      return new Promise<Page<Row>>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      });
    });
    renderWithIntl(<Refreshable load={load} />);
    fireEvent.click(await screen.findByRole('button', { name: /Load more/ }));
    expect(await screen.findByRole('button', { name: /Loading/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'refresh' }));
    await waitFor(() => {
      expect(firstLoads).toBe(2);
    });
    // El pie vuelve a ofrecer "Cargar más" (no se queda cargando para siempre).
    expect(await screen.findByRole('button', { name: /Load more/ })).toBeTruthy();
  });
});
