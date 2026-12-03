import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AuthDivider, GoogleSignInLink } from './google-sign-in';

describe('GoogleSignInLink', () => {
  it('is a keyboard-reachable link named by its text, with a decorative mark', () => {
    render(<GoogleSignInLink href="/api/v1/auth/google/start" label="Continue with Google" />);
    const link = screen.getByRole('link', { name: 'Continue with Google' });
    expect(link.getAttribute('href')).toBe('/api/v1/auth/google/start');
    expect(link.tabIndex).toBe(0);
    const svg = link.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('focusable')).toBe('false');
  });
});

describe('AuthDivider', () => {
  it('exposes a named separator', () => {
    render(<AuthDivider label="or" />);
    expect(screen.getByRole('separator', { name: 'or' })).toBeTruthy();
  });
});
