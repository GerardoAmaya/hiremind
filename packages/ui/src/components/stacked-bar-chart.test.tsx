import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { StackedBarChart } from './stacked-bar-chart';

afterEach(cleanup);

const BASE = {
  categories: [
    { id: '2026-12-01', label: '01' },
    { id: '2026-12-02', label: '02' },
  ],
  series: [
    { id: 'anthropic', label: 'anthropic', tone: 'amber' as const },
    { id: 'gemini', label: 'gemini', tone: 'candidate' as const },
  ],
  values: {
    '2026-12-01': { anthropic: 1.5, gemini: 0.5 },
    '2026-12-02': { anthropic: 0.25 },
  },
  formatValue: (v: number) => `$${v.toFixed(2)}`,
  summary: 'AI cost, 2 days, total $2.25',
  tableCaption: 'Cost per day',
  categoryHeader: 'Day',
  totalHeader: 'Total',
  showTableLabel: 'Show table',
  hideTableLabel: 'Hide table',
  emptyText: 'No data',
};

describe('StackedBarChart', () => {
  it('renders an accessible figure, a text legend and a data table with totals', () => {
    const { container } = render(<StackedBarChart {...BASE} />);
    expect(screen.getByRole('img', { name: 'AI cost, 2 days, total $2.25' })).toBeTruthy();
    // 3 segmentos con valor (el que falta no se dibuja), con relleno por token.
    const rects = container.querySelectorAll('rect');
    expect(rects).toHaveLength(3);
    expect(rects[0]?.getAttribute('class')).toBe('fill-amber-mark');
    expect(rects[0]?.getAttribute('style')).toBeNull();

    const table = screen.getByRole('table', { name: 'Cost per day' });
    const row = within(table).getByRole('row', { name: /01/ });
    expect(within(row).getByText('$2.00')).toBeTruthy();
    expect(within(table).getAllByText('$0.00')).toHaveLength(1);
  });

  it('toggles the table visibility and announces the state', () => {
    render(<StackedBarChart {...BASE} />);
    const button = screen.getByRole('button', { name: 'Show table' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(screen.getByRole('button', { name: 'Hide table' }).getAttribute('aria-expanded')).toBe(
      'true',
    );
  });

  it('shows the empty text when there is nothing to plot', () => {
    render(<StackedBarChart {...BASE} values={{}} />);
    expect(screen.getByText('No data')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });

  describe('paginated table', () => {
    const days = Array.from({ length: 25 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
    const PAGED = {
      ...BASE,
      categories: days.map((id) => ({ id, label: id.slice(-2) })),
      values: Object.fromEntries(days.map((id) => [id, { anthropic: 1 }])),
      tablePageSize: 10,
      tablePager: {
        label: 'Daily table pages',
        prev: 'Previous',
        next: 'Next',
        status: (page: number, pages: number) => `Page ${String(page)} of ${String(pages)}`,
      },
    };
    const rowLabels = () =>
      within(screen.getByRole('table', { name: 'Cost per day' }))
        .getAllByRole('row')
        .slice(1)
        .map((r) => within(r).getAllByRole('rowheader')[0]?.textContent);

    it('shows the most recent days first, a page at a time', () => {
      render(<StackedBarChart {...PAGED} />);
      expect(rowLabels()).toEqual(['25', '24', '23', '22', '21', '20', '19', '18', '17', '16']);
      expect(screen.getByText('Page 1 of 3')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /Next/ }));
      expect(rowLabels()[0]).toBe('15');
      expect(screen.getByText('Page 2 of 3')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /Next/ }));
      expect(rowLabels()).toHaveLength(5);
      expect(screen.getByRole<HTMLButtonElement>('button', { name: /Next/ }).disabled).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: /Previous/ }));
      expect(screen.getByText('Page 2 of 3')).toBeTruthy();
    });

    it('keeps the full chronological table when tablePageSize is not passed', () => {
      render(<StackedBarChart {...PAGED} tablePageSize={undefined} />);
      expect(rowLabels()).toHaveLength(25);
      expect(rowLabels()[0]).toBe('01');
      expect(screen.queryByRole('navigation', { name: 'Daily table pages' })).toBeNull();
    });
  });
});
