// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithIntl } from '@/test/render';

const login = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/auth', () => ({ authApi: { login, refresh: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('./google-sign-in', () => ({ GoogleSignIn: () => null }));

import { LoginForm } from './login-form';

afterEach(() => {
  cleanup();
  login.mockReset();
});

describe('LoginForm', () => {
  it('sends the credentials once and blocks the button while the request is pending', async () => {
    login.mockReturnValue(new Promise(() => undefined));
    renderWithIntl(<LoginForm next="/app" tryResume={false} expired={false} googleError={null} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'a-long-passphrase-123' },
    });
    const form = screen.getByRole('button', { name: /Sign in/ }).closest('form');
    if (!form) throw new Error('form not found');

    fireEvent.submit(form);
    fireEvent.submit(form);
    fireEvent.submit(form);

    await waitFor(() => {
      expect(login).toHaveBeenCalledTimes(1);
    });
    const button = screen.getByRole('button', { name: /Verifying/ });
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
  });
});
