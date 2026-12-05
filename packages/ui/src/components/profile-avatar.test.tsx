import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileAvatar } from './profile-avatar';

afterEach(() => {
  cleanup();
});

describe('ProfileAvatar', () => {
  it('shows the initials without a photo, decorative by default', () => {
    const { container } = render(<ProfileAvatar initials="AP" />);
    const box = container.firstElementChild;
    expect(box?.textContent).toBe('AP');
    expect(box?.getAttribute('aria-hidden')).toBe('true');
    expect(box?.getAttribute('data-avatar')).toBe('initials');
    expect(container.querySelector('img')).toBeNull();
  });

  it('shows the photo square with explicit size and falls back to initials if it fails', () => {
    const onError = vi.fn();
    const { container, rerender } = render(
      <ProfileAvatar
        initials="AP"
        src="https://storage.test/a.webp?sig=1"
        size="sm"
        onError={onError}
      />,
    );
    const img = container.querySelector('img');
    expect(img?.getAttribute('width')).toBe('40');
    expect(img?.getAttribute('height')).toBe('40');
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(container.firstElementChild?.className).toContain('border');
    // La URL firmada venció: se ven las iniciales.
    if (img) fireEvent.error(img);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('AP');
    expect(onError).toHaveBeenCalledWith('https://storage.test/a.webp?sig=1');
    // Una URL nueva (renovada) se vuelve a intentar.
    rerender(<ProfileAvatar initials="AP" src="https://storage.test/a.webp?sig=2" size="sm" />);
    expect(container.querySelector('img')).not.toBeNull();
  });

  it('can be named for assistive tech and drawn without the frame', () => {
    const { getByRole, container } = render(
      <ProfileAvatar initials="AP" alt="Ana Pérez" framed={false} />,
    );
    expect(getByRole('img', { name: 'Ana Pérez' })).toBeTruthy();
    expect(container.firstElementChild?.className).not.toContain('border-candidate');
  });
});
