import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BalanceCheck, isBalanced } from './balance-check';
import { applyPaste, GridEditor, parseTsv, type GridColumn, type GridRow } from './grid-editor';
import { TargetSum } from './target-sum';
import { splitTokens, TokenInput } from './token-input';

afterEach(cleanup);

const columns: GridColumn[] = [
  { key: 'ref', header: 'Ref' },
  {
    key: 'kind',
    header: 'Kind',
    kind: 'select',
    options: [
      { value: 'FEE', label: 'Bank fee' },
      { value: 'CHECK', label: 'Outstanding check' },
    ],
  },
  { key: 'amount', header: 'Amount', kind: 'number' },
];

let seq = 0;
const newRow = (): GridRow => ({ id: `r${++seq}`, ref: '', kind: '', amount: '' });

const labels = {
  addRow: 'Add row',
  actions: 'Actions',
  deleteRow: (n: number) => `Delete row ${n}`,
  cell: (column: string, n: number) => `${column}, row ${n}`,
  empty: 'No rows',
  pasted: (n: number) => `${n} rows pasted`,
  truncated: (max: number) => `Max ${max}`,
  rowAdded: (n: number) => `Row ${n} added`,
  rowDeleted: (n: number) => `Row ${n} deleted`,
  shortcuts: { next: 'next', insert: 'insert', delete: 'delete' },
};

function Grid({ max = 5 }: { max?: number }) {
  const [rows, setRows] = useState(() => [newRow()]);
  return (
    <GridEditor
      id="g"
      label="Grid"
      columns={columns}
      rows={rows}
      onChange={setRows}
      createRow={newRow}
      maxRows={max}
      labels={labels}
    />
  );
}

describe('parseTsv / applyPaste', () => {
  it('parses Excel TSV with quotes, CRLF and a trailing newline', () => {
    expect(parseTsv('a\tb\r\n"x\ty"\t"say ""hi"""\r\n')).toEqual([
      ['a', 'b'],
      ['x\ty', 'say "hi"'],
    ]);
  });

  it('fills from the focused cell, maps select labels, skips headers and respects the max', () => {
    const result = applyPaste(
      [newRow()],
      columns,
      { row: 0, col: 0 },
      [
        ['Ref', 'Kind', 'Amount'],
        ['BK-0001', 'bank fee', '12.5'],
        ['LB-0002', 'CHECK', '300'],
        ['LB-0003', 'nope', '1'],
      ],
      newRow,
      2,
    );
    expect(result.rows.map(({ ref, kind, amount }) => [ref, kind, amount])).toEqual([
      ['BK-0001', 'FEE', '12.5'],
      ['LB-0002', 'CHECK', '300'],
    ]);
    expect(result.truncated).toBe(true);
    expect(result.written).toBe(2);
  });
});

describe('GridEditor', () => {
  it('adds rows with Enter / Ctrl+Enter, deletes with Ctrl+Shift+Backspace and pastes TSV', () => {
    render(<Grid />);
    const first = screen.getByRole('textbox', { name: 'Ref, row 1' });
    fireEvent.keyDown(first, { key: 'Enter' });
    expect(screen.getByRole('textbox', { name: 'Ref, row 2' })).toBeTruthy();
    fireEvent.keyDown(first, { key: 'Enter', ctrlKey: true });
    expect(screen.getAllByRole('button', { name: /Delete row/ })).toHaveLength(3);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Ref, row 3' }), {
      key: 'Backspace',
      ctrlKey: true,
      shiftKey: true,
    });
    expect(screen.getAllByRole('button', { name: /Delete row/ })).toHaveLength(2);

    fireEvent.paste(first, {
      clipboardData: { getData: () => 'BK-0009\tBank fee\t15\nLB-0001\tOutstanding check\t200\n' },
    });
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Ref, row 2' }).value).toBe(
      'LB-0001',
    );
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Kind, row 1' }).value).toBe(
      'FEE',
    );
    expect(screen.getByText('2 rows pasted')).toBeTruthy();
  });
});

describe('BalanceCheck / TargetSum / TokenInput', () => {
  it('compares in cents and labels the state with text', () => {
    expect(isBalanced(0.1 + 0.2, 0.3)).toBe(true);
    const format = (n: number) => n.toFixed(2);
    const l = {
      debit: 'Dr',
      credit: 'Cr',
      balanced: 'Balanced',
      unbalanced: (d: string) => `Off by ${d}`,
    };
    render(<BalanceCheck debit={100} credit={60} format={format} labels={l} size="full" />);
    expect(screen.getByText('Off by 40.00')).toBeTruthy();
    render(<TargetSum total={85} target={100} label="Weights" status="15 missing" />);
    expect(screen.getByText('15 missing')).toBeTruthy();
  });

  it('splits a pasted column into chips, dedupes and keeps what it does not recognize', () => {
    expect(splitTokens('FAC-0001\nFAC-0002, x;')).toEqual(['FAC-0001', 'FAC-0002', 'x']);
    const onChange = vi.fn();
    render(
      <TokenInput
        id="refs"
        label="Refs"
        values={['FAC-0001']}
        onChange={onChange}
        max={10}
        normalize={(raw) => (/^fac-\d{4}$/i.test(raw) ? raw.toUpperCase() : null)}
        labels={{
          remove: (t) => `Remove ${t}`,
          rejected: (t) => `Not recognized: ${t}`,
          added: (n) => `${n} added`,
          clear: 'Clear',
        }}
      />,
    );
    fireEvent.paste(screen.getByLabelText('Refs', { selector: 'input' }), {
      clipboardData: { getData: () => 'fac-0001\nfac-0002\nbad' },
    });
    expect(onChange).toHaveBeenCalledWith(['FAC-0001', 'FAC-0002']);
    expect(screen.getByText('Not recognized: bad')).toBeTruthy();
  });
});
