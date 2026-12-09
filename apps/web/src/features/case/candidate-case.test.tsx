// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { AccountingCaseAnswersDraft } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloads } from '@/features/challenge/finance-ui';
import { candidateCase, inProgressCase } from '@/test/case-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { CandidateCaseView } from './candidate-case';

const PATH = '/candidate/case';
const INTERVIEW_ID = '00000000-0000-4000-8000-000000000042';
const BACKUP_KEY = `hm:case-accounting:${INTERVIEW_ID}`;
const interview = {
  method: 'GET',
  path: '/candidate/interview',
  status: 200,
  body: {
    interviewId: INTERVIEW_ID,
    status: 'CHALLENGE',
    candidateName: 'Ada',
    organizationName: 'Acme',
    jobTitle: 'Accountant',
    language: 'en',
    challengeMinutes: 60,
    behavioralPersona: { name: 'Lucía', avatarUrl: null },
    consentRequired: false,
    linkExpiresAt: '2026-12-10T10:00:00.000Z',
  },
};

const validDraft: AccountingCaseAnswersDraft = {
  reconciliationItems: [{ transactionRef: 'BK-0031', kind: 'BANK_FEE', amount: 45 }],
  adjustingEntries: [
    { account: '5305', debit: 45, memo: 'Bank fee' },
    { account: '1105', credit: 45, memo: '' },
  ],
  note: 'The bank charged a maintenance fee that was not recorded in the books; we record it now.',
};

const savedAt = (iso = new Date().toISOString()) => ({ savedAt: iso });

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const cell = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const select = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name });
// La cuenta lleva sugerencias del catálogo (datalist): se anuncia como combobox.
const combo = (name: string) => screen.getByRole<HTMLInputElement>('combobox', { name });
// FileList mínimo: el componente usa files.item(0).
const fileList = (file: File) => ({ 0: file, length: 1, item: () => file });

describe('CandidateCaseView · start', () => {
  it('starts only after confirming and shows the workbook download and the editors', async () => {
    const open = vi.spyOn(downloads, 'open').mockImplementation(() => undefined);
    const fetch = mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 200, body: candidateCase() },
      { method: 'POST', path: `${PATH}/start`, status: 200, body: inProgressCase() },
      {
        method: 'GET',
        path: `${PATH}/workbook`,
        status: 200,
        body: { url: 'https://r2.example.com/c.xlsx?sig=1', expiresAt: '2026-12-03T10:05:00.000Z' },
      },
    ]);
    renderWithIntl(<CandidateCaseView />);
    expect(await screen.findByText(/reconcile a bank account in Excel/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Start the case/ }));
    const dialog = screen.getByRole('dialog', { name: 'Start now?' });
    expect(callsTo(fetch, 'POST', `${PATH}/start`)).toBe(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start now' }));

    expect(await screen.findByRole('timer', { name: 'Time left' })).toBeTruthy();
    const column = screen.getByRole('complementary', { name: 'The case' });
    expect(within(column).getByText('Medisur Distribuciones')).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Reconciliation items' })).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Adjusting entries' })).toBeTruthy();

    fireEvent.click(within(column).getByRole('button', { name: /Download workbook/ }));
    await waitFor(() => {
      expect(open).toHaveBeenCalledWith('https://r2.example.com/c.xlsx?sig=1');
    });
  });

  it('shows the locked screen when there is no CASE round yet (404)', async () => {
    mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 404, body: { error: 'not_found', message: 'x' } },
    ]);
    renderWithIntl(<CandidateCaseView />);
    expect(await screen.findByText('The case opens after the voice round.')).toBeTruthy();
  });
});

describe('CandidateCaseView · accounting editors', () => {
  async function open(extra = {}) {
    const fetch = mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 200, body: inProgressCase(extra) },
      { method: 'PUT', path: `${PATH}/draft`, status: 200, body: savedAt() },
    ]);
    renderWithIntl(<CandidateCaseView />);
    await screen.findByRole('timer', { name: 'Time left' });
    return fetch;
  }

  it('adds rows with Enter and Ctrl+Enter and deletes them with Ctrl+Shift+Backspace', async () => {
    await open();
    const first = cell('Reference, row 1');
    fireEvent.keyDown(first, { key: 'Enter' });
    expect(cell('Reference, row 2')).toBeTruthy();
    fireEvent.keyDown(cell('Reference, row 2'), { key: 'Enter', ctrlKey: true });
    expect(cell('Reference, row 3')).toBeTruthy();
    fireEvent.keyDown(cell('Reference, row 3'), {
      key: 'Backspace',
      ctrlKey: true,
      shiftKey: true,
    });
    expect(screen.queryByRole('textbox', { name: 'Reference, row 3' })).toBeNull();
    // También con el botón de cada fila.
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete row 2' })[0] as HTMLElement);
    expect(screen.queryByRole('textbox', { name: 'Reference, row 2' })).toBeNull();
    expect(await screen.findByText('Row 2 deleted.')).toBeTruthy();
  });

  it('pastes rows copied from Excel, normalizing references and types', async () => {
    await open();
    fireEvent.paste(cell('Reference, row 1'), {
      clipboardData: {
        getData: () =>
          'bk-31\tBank fee\t45\nLB 19\tDuplicate entry\t1,980.00\nLB-0040\tnot a type\t12\n',
      },
    });
    expect(cell('Reference, row 1').value).toBe('BK-0031');
    expect(cell('Reference, row 2').value).toBe('LB-0019');
    expect(select('Type, row 1').value).toBe('BANK_FEE');
    expect(select('Type, row 2').value).toBe('DUPLICATE_ENTRY');
    expect(select('Type, row 3').value).toBe('');
    expect(cell('Amount, row 2').value).toBe('1,980.00');
    expect(screen.getByText('3 rows pasted')).toBeTruthy();
  });

  it('checks debits = credits per entry and in total, live', async () => {
    await open();
    fireEvent.change(combo('Account, row 1'), { target: { value: '5305' } });
    fireEvent.change(cell('Debit, row 1'), { target: { value: '45' } });
    fireEvent.change(combo('Account, row 2'), { target: { value: '1105' } });
    fireEvent.change(cell('Credit, row 2'), { target: { value: '40' } });
    const total = screen
      .getAllByRole('status')
      .find((el) => el.textContent.includes('Total debit'));
    expect(total?.textContent).toMatch(/Off by 5\.00/);
    expect(total?.getAttribute('data-state')).toBe('off');

    fireEvent.change(cell('Credit, row 2'), { target: { value: '45' } });
    expect(total?.textContent).toMatch(/Balanced/);
    // El asiento quedó cerrado: AJ-1 en la primera línea y su testigo en la última.
    const entries = screen.getByRole('table', { name: 'Adjusting entries' });
    expect(within(entries).getByText('AJ-1')).toBeTruthy();
    expect(within(entries).getAllByText('Balanced')).toHaveLength(1);
  });

  it('autosaves 1.5 s after the last change and keeps a local copy', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetch = await open();
    fireEvent.change(cell('Reference, row 1'), { target: { value: 'BK-0031' } });
    fireEvent.change(cell('Amount, row 1'), { target: { value: '45' } });
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
    });
    expect(callsTo(fetch, 'PUT', `${PATH}/draft`)).toBe(1);
    const call = fetch.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(call?.[1]?.body)).reconciliationItems).toEqual([
      { transactionRef: 'BK-0031', amount: 45 },
    ]);
    expect(await screen.findByText(/^Saved \d{2}:\d{2}:\d{2}/)).toBeTruthy();
    expect(localStorage.getItem(BACKUP_KEY)).toContain('BK-0031');
  });

  it('switches to a read-only "time\'s up" state on 409', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 200, body: inProgressCase() },
      {
        method: 'PUT',
        path: `${PATH}/draft`,
        status: 409,
        body: { error: 'conflict', message: 'deadline passed' },
      },
    ]);
    renderWithIntl(<CandidateCaseView />);
    await screen.findByRole('timer', { name: 'Time left' });
    fireEvent.change(cell('Reference, row 1'), { target: { value: 'BK-0001' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
    });
    expect(await screen.findByText("Time's up.")).toBeTruthy();
    expect(cell('Reference, row 1').matches(':disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
    expect(screen.getByText('Read only')).toBeTruthy();
  });

  it('restores the local backup when it is newer than the server draft', async () => {
    localStorage.setItem(
      BACKUP_KEY,
      JSON.stringify({
        editedAt: new Date().toISOString(),
        draft: {
          ...validDraft,
          note: 'Typed while offline, long enough to be a real note for sure.',
        },
      }),
    );
    await open({
      accountingDraft: { note: 'Old server version' },
      savedAt: new Date(Date.now() - 600_000).toISOString(),
    });
    expect(screen.getByText(/We restored changes from this device/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>(/Note \(IFRS\)/).value).toMatch(
      /Typed while offline/,
    );
    expect(cell('Reference, row 1').value).toBe('BK-0031');
  });

  it('validates before submitting: empty table, short note, bad amounts and unbalanced entries', async () => {
    const fetch = await open();
    fireEvent.change(combo('Account, row 1'), { target: { value: '5305' } });
    fireEvent.change(cell('Debit, row 1'), { target: { value: 'abc' } });
    fireEvent.change(combo('Account, row 2'), { target: { value: '1105' } });
    fireEvent.change(cell('Credit, row 2'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    const summary = await screen.findByRole('alert');
    expect(within(summary).getByText(/things to fix before submitting/)).toBeTruthy();
    expect(
      within(summary).getByRole('link', { name: 'Reconciliation items' }).getAttribute('href'),
    ).toBe('#f-reconciliationItems');
    expect(
      within(summary)
        .getByRole('link', { name: 'Adjusting entries · row 1 · Debit' })
        .getAttribute('href'),
    ).toBe('#f-adjustingEntries-r0-debit');
    expect(within(summary).getByText(/Write a number/)).toBeTruthy();
    expect(within(summary).getByText(/Total debits must equal total credits/)).toBeTruthy();
    expect(within(summary).getByText(/At least 50 characters/)).toBeTruthy();
    expect(cell('Debit, row 1').getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(callsTo(fetch, 'POST', `${PATH}/submit`)).toBe(0);
  });

  it('submits valid answers after confirming and shows the read-only summary', async () => {
    const fetch = mockFetch([
      interview,
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: inProgressCase({ accountingDraft: validDraft, savedAt: new Date().toISOString() }),
      },
      {
        method: 'POST',
        path: `${PATH}/submit`,
        status: 200,
        body: inProgressCase({
          status: 'SUBMITTED',
          accountingDraft: validDraft,
          submittedAt: new Date().toISOString(),
        }),
      },
    ]);
    renderWithIntl(<CandidateCaseView />);
    await screen.findByRole('timer', { name: 'Time left' });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const dialog = screen.getByRole('dialog', { name: 'Submit now?' });
    expect(within(dialog).getByText(/haven't uploaded your working workbook/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));

    expect(await screen.findByText('Case submitted.')).toBeTruthy();
    const call = fetch.mock.calls.find(([input]) => input === `/api/v1${PATH}/submit`);
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body.adjustingEntries).toEqual([
      { account: '5305', debit: 45, credit: 0, memo: 'Bank fee' },
      { account: '1105', debit: 0, credit: 45, memo: '' },
    ]);
    expect(screen.getByText('BK-0031')).toBeTruthy();
    expect(screen.getByText('No working workbook was uploaded.')).toBeTruthy();
  });
});

describe('CandidateCaseView · evidence', () => {
  it('rejects a non-xlsx file on the client without calling the API', async () => {
    const fetch = mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 200, body: inProgressCase() },
    ]);
    const send = vi.fn();
    vi.stubGlobal(
      'XMLHttpRequest',
      vi.fn(() => ({ open: vi.fn(), send, setRequestHeader: vi.fn(), upload: {} })),
    );
    renderWithIntl(<CandidateCaseView />);
    await screen.findByRole('timer', { name: 'Time left' });
    const input = screen.getByLabelText('Working file (.xlsx)');
    const csv = new File(['a,b'], 'work.csv', { type: 'text/csv' });
    fireEvent.change(input, { target: { files: fileList(csv) } });
    expect(await screen.findByText(/Only \.xlsx files are accepted/)).toBeTruthy();
    const big = new File([new Uint8Array(6 * 1024 * 1024)], 'work.xlsx');
    fireEvent.change(input, { target: { files: fileList(big) } });
    expect(await screen.findByText(/larger than 5\.0 MB/)).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    expect(fetch.mock.calls.some(([url]) => String(url).includes('evidence'))).toBe(false);
  });

  it('uploads an .xlsx and shows only what the server confirmed', async () => {
    mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 200, body: inProgressCase() },
      {
        method: 'POST',
        path: `${PATH}/evidence`,
        status: 200,
        body: { uploadedAt: '2026-12-03T10:20:00.000Z', sizeBytes: 2048 },
      },
    ]);
    // Sin XMLHttpRequest el cliente cae a fetch (multipart).
    vi.stubGlobal('XMLHttpRequest', undefined);
    renderWithIntl(<CandidateCaseView />);
    await screen.findByRole('timer', { name: 'Time left' });
    const file = new File(['PK'], 'my-work.xlsx');
    fireEvent.change(screen.getByLabelText('Working file (.xlsx)'), {
      target: { files: fileList(file) },
    });
    expect(await screen.findByText(/Workbook received .+ · 2 KB/)).toBeTruthy();
    expect(screen.queryByText('my-work.xlsx')).toBeNull();
  });

  it('offers to fill the form with the answer sheets and applies them on request', async () => {
    mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 200, body: inProgressCase() },
      {
        method: 'POST',
        path: `${PATH}/evidence`,
        status: 200,
        body: {
          uploadedAt: '2026-12-03T10:20:00.000Z',
          sizeBytes: 2048,
          prefill: {
            accounting: {
              reconciliationItems: [
                { transactionRef: 'BK-0012', kind: 'BANK_FEE', amount: 35.5 },
                { transactionRef: 'LB-0040', kind: 'DEPOSIT_IN_TRANSIT', amount: 1250 },
              ],
              adjustingEntries: [{ account: '6105 Comisiones', debit: 35.5 }],
            },
          },
        },
      },
    ]);
    vi.stubGlobal('XMLHttpRequest', undefined);
    renderWithIntl(<CandidateCaseView />);
    await screen.findByRole('timer', { name: 'Time left' });
    fireEvent.change(screen.getByLabelText('Working file (.xlsx)'), {
      target: { files: fileList(new File(['PK'], 'my-work.xlsx')) },
    });
    // Se ofrece, no se aplica solo: el formulario sigue como estaba hasta que lo pida.
    expect(
      await screen.findByText(/2 reconciling items and 1 entry line in the answer sheets/),
    ).toBeTruthy();
    expect(screen.queryByDisplayValue('BK-0012')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Fill the form' }));
    expect(screen.getByDisplayValue('BK-0012')).toBeTruthy();
    expect(screen.getByDisplayValue('LB-0040')).toBeTruthy();
    expect(screen.getByDisplayValue('6105 Comisiones')).toBeTruthy();
    expect(screen.getByText(/Review the tables above before you submit/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fill the form' })).toBeNull();
  });
});

describe('CandidateCaseView · audit editors', () => {
  it('collects sample refs from a pasted column and validates the findings', async () => {
    const fetch = mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 200, body: inProgressCase({ template: 'AUDIT' }) },
      { method: 'PUT', path: `${PATH}/draft`, status: 200, body: savedAt() },
    ]);
    renderWithIntl(<CandidateCaseView />);
    await screen.findByRole('timer', { name: 'Time left' });
    expect(screen.getByRole('table', { name: 'Exceptions found' })).toBeTruthy();

    const refs = screen.getByLabelText('Transactions in your sample', { selector: 'input' });
    fireEvent.paste(refs, { clipboardData: { getData: () => 'fac-12\nFAC-0013\nFAC-0013\nnope' } });
    expect(screen.getByRole('button', { name: 'Remove FAC-0012' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove FAC-0013' })).toBeTruthy();
    expect(screen.getByText('Not recognized: nope')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Sample size'), { target: { value: '25' } });
    expect(screen.getByText('You listed 2 transactions but declared a sample of 25.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const summary = await screen.findByRole('alert');
    expect(within(summary).getByRole('link', { name: 'Sample · Method' })).toBeTruthy();
    expect(within(summary).getByRole('link', { name: 'Findings' })).toBeTruthy();
    expect(callsTo(fetch, 'POST', `${PATH}/submit`)).toBe(0);
  });
});
