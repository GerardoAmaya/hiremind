import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataTable } from './data-table';
import { LoadMore } from './load-more';
import { Pager, pageCount } from './pager';

afterEach(cleanup);

const labels = {
  more: 'Load more',
  loading: 'Loading…',
  status: '25 loaded · more available',
  end: 'All 30 loaded',
  retry: 'Retry',
};

describe('LoadMore', () => {
  it('announces the status and loads the next page from the keyboard-native button', () => {
    const onLoadMore = vi.fn();
    render(<LoadMore shown={25} hasMore loading={false} onLoadMore={onLoadMore} labels={labels} />);
    expect(screen.getByRole('status').textContent).toBe(labels.status);
    fireEvent.click(screen.getByRole('button', { name: /Load more/ }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('marks the button busy while loading', () => {
    render(<LoadMore shown={25} hasMore loading onLoadMore={() => undefined} labels={labels} />);
    const button = screen.getByRole('button', { name: /Loading/ });
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the end state without a button, and nothing for an empty list', () => {
    const { rerender, container } = render(
      <LoadMore
        shown={30}
        hasMore={false}
        loading={false}
        onLoadMore={() => undefined}
        labels={labels}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe(labels.end);
    expect(screen.queryByRole('button')).toBeNull();
    rerender(
      <LoadMore
        shown={0}
        hasMore={false}
        loading={false}
        onLoadMore={() => undefined}
        labels={labels}
      />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('offers a retry after an error', () => {
    const onLoadMore = vi.fn();
    render(
      <LoadMore
        shown={25}
        hasMore
        loading={false}
        error="Network error"
        onLoadMore={onLoadMore}
        labels={labels}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe('Network error');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onLoadMore).toHaveBeenCalled();
  });
});

describe('Pager', () => {
  it('computes pages and disables the edges', () => {
    expect(pageCount(0, 20)).toBe(1);
    expect(pageCount(41, 20)).toBe(3);
    const onPage = vi.fn();
    render(
      <Pager
        page={1}
        pages={3}
        onPage={onPage}
        label="Orgs pages"
        labels={{ prev: 'Prev', next: 'Next', status: 'Page 1 of 3' }}
      />,
    );
    expect(screen.getByRole('navigation', { name: 'Orgs pages' })).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /Prev/ }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(onPage).toHaveBeenCalledWith(2);
  });
});

describe('DataTable rows', () => {
  it('exposes a focus target per row and skeleton rows while loading more', () => {
    const { container } = render(
      <DataTable
        caption="People"
        rows={[{ id: 'a', name: 'Ana' }]}
        rowKey={(r) => r.id}
        loadingRows={2}
        columns={[{ id: 'name', header: 'Name', rowHeader: true, cell: (r) => r.name }]}
      />,
    );
    const row = container.querySelector<HTMLElement>('[data-row-key="a"]');
    expect(row?.tabIndex).toBe(-1);
    expect(container.querySelectorAll('tr[aria-hidden]')).toHaveLength(2);
  });
});
