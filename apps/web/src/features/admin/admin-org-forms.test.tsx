// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { orgDetail, orgItem } from '@/test/admin-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { QuotaForm } from './quota-form';
import { SuspendDialog } from './suspend-dialog';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ORG = orgItem(1);
const SUSPEND = `/admin/orgs/${ORG.id}/suspend`;
const QUOTAS = `/admin/orgs/${ORG.id}/quotas`;

function bodyOf(fetch: ReturnType<typeof mockFetch>, method: string, path: string): unknown {
  const call = fetch.mock.calls.find(
    ([input, init]) => input === `/api/v1${path}` && init?.method === method,
  );
  return JSON.parse(String(call?.[1]?.body));
}

function renderDialog(onDone = vi.fn()) {
  renderWithIntl(<SuspendDialog mode="suspend" open org={ORG} onClose={vi.fn()} onDone={onDone} />);
  return onDone;
}

describe('SuspendDialog', () => {
  it('requires a reason of 10+ characters and the slug before submitting', () => {
    const fetch = mockFetch([]);
    renderDialog();
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Suspend company' });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'too short' } });
    fireEvent.change(screen.getByLabelText('Type company-1 to confirm'), {
      target: { value: 'company-1' },
    });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: '   abc      ' } });
    expect(submit.disabled).toBe(true);
    expect(callsTo(fetch, 'POST', SUSPEND)).toBe(0);
  });

  it('sends the reason and reports the updated detail', async () => {
    const detail = orgDetail({ status: 'SUSPENDED', suspendedAt: '2026-12-03T10:00:00.000Z' });
    const fetch = mockFetch([{ method: 'POST', path: SUSPEND, status: 200, body: detail }]);
    const onDone = renderDialog();
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Abuse of the demo quota' },
    });
    fireEvent.change(screen.getByLabelText('Type company-1 to confirm'), {
      target: { value: 'company-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Suspend company' }));
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1);
    });
    expect(bodyOf(fetch, 'POST', SUSPEND)).toEqual({ reason: 'Abuse of the demo quota' });
  });

  it('explains a 409 conflict', async () => {
    mockFetch([
      {
        method: 'POST',
        path: SUSPEND,
        status: 409,
        body: { error: 'conflict', message: 'already' },
      },
    ]);
    renderDialog();
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Abuse of the demo quota' },
    });
    fireEvent.change(screen.getByLabelText('Type company-1 to confirm'), {
      target: { value: 'company-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Suspend company' }));
    expect(await screen.findByText(/already suspended or you're a member/)).toBeTruthy();
  });
});

describe('QuotaForm', () => {
  function renderForm(onSaved = vi.fn()) {
    renderWithIntl(<QuotaForm orgId={ORG.id} quotas={ORG.quotas} onSaved={onSaved} />);
    return onSaved;
  }

  it('validates numbers and the reason without calling the API', () => {
    const fetch = mockFetch([]);
    renderForm();
    fireEvent.change(screen.getByLabelText('Interviews per day'), { target: { value: '2.5' } });
    fireEvent.change(screen.getByLabelText('Monthly AI cap (USD)'), {
      target: { value: '5000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save quotas' }));
    expect(screen.getByText(/Use a whole number between 0 and 1000/)).toBeTruthy();
    expect(screen.getByText(/Use an amount between 0 and 1000/)).toBeTruthy();
    expect(screen.getByText('Write a reason between 10 and 500 characters.')).toBeTruthy();
    expect(document.activeElement?.id).toBe('admin-quota-interviewsPerDay');
    expect(callsTo(fetch, 'PATCH', QUOTAS)).toBe(0);
  });

  it('sends empty fields as null (platform default) with the reason', async () => {
    const fetch = mockFetch([{ method: 'PATCH', path: QUOTAS, status: 200, body: orgDetail() }]);
    const onSaved = renderForm();
    fireEvent.change(screen.getByLabelText('Interviews per day'), { target: { value: '40' } });
    fireEvent.change(screen.getByLabelText('Reason for the change'), {
      target: { value: 'Pilot with a bigger hiring team' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save quotas' }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(bodyOf(fetch, 'PATCH', QUOTAS)).toEqual({
      interviewsPerDay: 40,
      monthlyAiBudgetUsd: null,
      reason: 'Pilot with a bigger hiring team',
    });
    expect(screen.getByText('Quotas saved.')).toBeTruthy();
  });
});
