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

  it('marks the button busy while loading but keeps it focusable (no native disabled)', () => {
    const onLoadMore = vi.fn();
    render(<LoadMore shown={25} hasMore loading onLoadMore={onLoadMore} labels={labels} />);
    const button = screen.getByRole('button', { name: /Loading/ });
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    // `disabled` mandaría el foco al <body>; con aria-disabled el foco se queda y el clic se ignora.
    expect((button as HTMLButtonElement).disabled).toBe(false);
    button.focus();
    fireEvent.click(button);
    expect(onLoadMore).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
  });

  it('draws a full box when detached from a bordered list', () => {
    const { container, rerender } = render(
      <LoadMore shown={25} hasMore loading={false} onLoadMore={() => undefined} labels={labels} />,
    );
    const footer = () => container.querySelector('[data-slot="load-more"]');
    expect(footer()?.className).toContain('border-t-0');
    rerender(
      <LoadMore
        shown={25}
        hasMore
        loading={false}
        attached={false}
        onLoadMore={() => undefined}
        labels={labels}
      />,
    );
    expect(footer()?.className).not.toContain('border-t-0');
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
