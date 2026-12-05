// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { CandidateAccountProfile } from '@hiremind/shared';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCandidateSession } from '@/lib/candidate/session';
import { UUID } from '@/test/challenge-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { CandidateMenu } from './candidate-menu';
import { PhotoCard } from './photo-card';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
  usePathname: () => '/careers/acme-1a2b3c/job',
  useSearchParams: () => new URLSearchParams(),
}));

const PHOTO_URL = 'https://storage.test/candidate-accounts%2Fx%2Fphoto-1.webp?X-Amz-Expires=900';

const profile: CandidateAccountProfile = {
  id: UUID(9),
  email: 'ana@example.test',
  name: 'Ana Pérez',
  phone: null,
  location: null,
  headline: null,
  summary: null,
  links: [],
  languages: [],
  locale: 'en',
  cvs: {},
  photo: null,
  googlePhotoAvailable: false,
  signInMethods: ['email'],
  consentVersion: 'v',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
};

const withPhoto: CandidateAccountProfile = {
  ...profile,
  photo: {
    url: PHOTO_URL,
    expiresAt: '2026-12-01T10:15:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  },
};

function chooseFile(file: File) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('No file input');
  fireEvent.change(input, { target: { files: { 0: file, length: 1, item: () => file } } });
}

const jpeg = () =>
  new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'me.jpg', { type: 'image/jpeg' });

beforeEach(() => {
  resetCandidateSession();
  // jsdom no implementa las URL blob: de la vista previa.
  URL.createObjectURL = vi.fn(() => 'blob:preview-1');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PhotoCard', () => {
  it('shows initials and the privacy note without a photo; Google only when available', () => {
    renderWithIntl(<PhotoCard profile={profile} onChange={vi.fn()} />);
    const card = screen.getByTestId('photo-card');
    expect(within(card).getByRole('heading', { name: 'Profile photo' })).toBeTruthy();
    expect(
      within(card).getByText('Only you see your photo; companies never receive it.'),
    ).toBeTruthy();
    expect(within(card).getByText('AP')).toBeTruthy();
    expect(card.querySelector('img')).toBeNull();
    expect(within(card).getByRole('button', { name: 'Upload photo' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: /Google/ })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Remove photo' })).toBeNull();

    cleanup();
    renderWithIntl(
      <PhotoCard profile={{ ...profile, googlePhotoAvailable: true }} onChange={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Use my Google photo' })).toBeTruthy();
  });

  it('says it in Spanish too', () => {
    renderWithIntl(<PhotoCard profile={profile} onChange={vi.fn()} />, 'es');
    expect(screen.getByText('Solo tú ves tu foto; las empresas no la reciben.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Subir foto' })).toBeTruthy();
  });

  it('validates the file, previews it and uploads only after Save', async () => {
    const fetchMock = mockFetch([
      { method: 'POST', path: '/candidate-account/photo', status: 200, body: withPhoto },
    ]);
    const onChange = vi.fn();
    renderWithIntl(<PhotoCard profile={profile} onChange={onChange} />);
    const upload = screen.getByRole('button', { name: 'Upload photo' });
    fireEvent.click(upload);
    expect(upload.getAttribute('aria-expanded')).toBe('true');

    chooseFile(new File(['GIF89a'], 'anim.gif', { type: 'image/gif' }));
    expect(await screen.findByText('Use a JPEG, PNG or WebP image.')).toBeTruthy();
    chooseFile(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' }));
    expect(await screen.findByText('The photo is larger than 5 MB.')).toBeTruthy();
    expect(callsTo(fetchMock, 'POST', '/candidate-account/photo')).toBe(0);

    chooseFile(jpeg());
    const preview = await screen.findByRole('img', { name: 'Preview of your new photo' });
    expect(preview.getAttribute('src')).toBe('blob:preview-1');
    expect(screen.getByText('Centered and square, as we will save it.')).toBeTruthy();
    expect(callsTo(fetchMock, 'POST', '/candidate-account/photo')).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Save photo' }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(withPhoto);
    });
    const call = fetchMock.mock.calls.find(
      ([input]) => input === '/api/v1/candidate-account/photo',
    );
    const body = call?.[1]?.body;
    expect(body).toBeInstanceOf(FormData);
    expect((body as FormData).get('photo')).toBeInstanceOf(File);
    expect(await screen.findByText('We saved your photo.')).toBeTruthy();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-1');
  });

  it('cancels a preview without uploading', async () => {
    const fetchMock = mockFetch([]);
    renderWithIntl(<PhotoCard profile={profile} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Upload photo' }));
    chooseFile(jpeg());
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('img', { name: 'Preview of your new photo' })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps keyboard focus: Save after choosing, the file picker after cancelling', async () => {
    mockFetch([]);
    const onPendingChange = vi.fn();
    renderWithIntl(
      <PhotoCard profile={profile} onChange={vi.fn()} onPendingChange={onPendingChange} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Upload photo' }));
    chooseFile(jpeg());
    const save = await screen.findByRole('button', { name: 'Save photo' });
    await waitFor(() => {
      expect(document.activeElement).toBe(save);
    });
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    // La vista previa se anuncia una vez, con el nombre del archivo (que puede partirse).
    const status = screen.getByText('Preview of me.jpg. Save it to use it.');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.parentElement?.className).toContain('break-words');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(document.activeElement?.getAttribute('type')).toBe('file');
    });
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
  });

  it('explains a server rejection without leaking the technical message', async () => {
    mockFetch([
      {
        method: 'POST',
        path: '/candidate-account/photo',
        status: 422,
        body: { error: 'validation_failed', message: 'Invalid photo: dimensions must be…' },
      },
    ]);
    renderWithIntl(<PhotoCard profile={profile} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Upload photo' }));
    chooseFile(jpeg());
    fireEvent.click(await screen.findByRole('button', { name: 'Save photo' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('We could not use that image');
    expect(alert.textContent).not.toContain('dimensions must be');
    // El botón (deshabilitado mientras subía) no retiene el foco: va al aviso.
    await waitFor(() => {
      expect(document.activeElement).toBe(alert);
    });
  });

  it('copies the Google photo in one click and reports a failure', async () => {
    const fetchMock = mockFetch([
      { method: 'POST', path: '/candidate-account/photo/google', status: 502, body: {} },
      { method: 'POST', path: '/candidate-account/photo/google', status: 200, body: withPhoto },
    ]);
    const onChange = vi.fn();
    renderWithIntl(
      <PhotoCard profile={{ ...profile, googlePhotoAvailable: true }} onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use my Google photo' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'We could not get your Google photo',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use my Google photo' }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(withPhoto);
    });
    expect(callsTo(fetchMock, 'POST', '/candidate-account/photo/google')).toBe(2);
    expect(await screen.findByText('We copied your Google photo.')).toBeTruthy();
  });

  it('shows the current photo and removes it only after confirming', async () => {
    const fetchMock = mockFetch([
      { method: 'DELETE', path: '/candidate-account/photo', status: 200, body: profile },
    ]);
    const onChange = vi.fn();
    renderWithIntl(<PhotoCard profile={withPhoto} onChange={onChange} />);
    const img = screen.getByRole('img', { name: 'Your profile photo' });
    expect(img.getAttribute('src')).toBe(PHOTO_URL);
    expect(img.getAttribute('width')).toBe('112');
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }));
    expect(callsTo(fetchMock, 'DELETE', '/candidate-account/photo')).toBe(0);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove photo' }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(profile);
    });
    expect(callsTo(fetchMock, 'DELETE', '/candidate-account/photo')).toBe(1);
    await waitFor(() => {
      expect(document.activeElement?.textContent).toContain('We removed your photo.');
    });
  });

  it('renews an expired signed URL once, then says the photo could not be shown', async () => {
    const fresh = `${PHOTO_URL}&renewed=1`;
    const fetchMock = mockFetch([
      {
        method: 'GET',
        path: '/candidate-account/photo/url',
        status: 200,
        body: { url: fresh, expiresAt: '2026-12-01T10:30:00.000Z' },
      },
    ]);
    function Harness() {
      const [value, setValue] = useState(withPhoto);
      return <PhotoCard profile={value} onChange={setValue} />;
    }
    renderWithIntl(<Harness />);
    fireEvent.error(screen.getByRole('img', { name: 'Your profile photo' }));
    const card = screen.getByTestId('photo-card');
    await waitFor(() => {
      expect(card.querySelector('img')?.getAttribute('src')).toBe(fresh);
    });
    const renewed = card.querySelector('img');
    if (!renewed) throw new Error('No renewed photo');
    expect(callsTo(fetchMock, 'GET', '/candidate-account/photo/url')).toBe(1);

    // La nueva tampoco carga: iniciales decorativas y el texto lo dice (sin pedir otra).
    fireEvent.error(renewed);
    expect(
      await screen.findByText('We could not show your photo. Reload the page to try again.'),
    ).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'Your profile photo' })).toBeNull();
    expect(callsTo(fetchMock, 'GET', '/candidate-account/photo/url')).toBe(1);
  });
});

describe('CandidateMenu avatar', () => {
  const session = (photoUrl?: string | null) => ({
    account: {
      id: UUID(9),
      email: 'ana@example.test',
      name: 'Ana Pérez',
      locale: 'en',
      hasCv: true,
      ...(photoUrl === undefined ? {} : { photoUrl }),
    },
  });

  it('shows the photo to the person when the session has one', async () => {
    mockFetch([
      { method: 'GET', path: '/candidate-auth/me', status: 200, body: session(PHOTO_URL) },
    ]);
    renderWithIntl(<CandidateMenu hint />);
    const button = await screen.findByRole('button', { name: /Ana\s*account menu/ });
    const img = button.querySelector('img');
    expect(img?.getAttribute('src')).toBe(PHOTO_URL);
    // Decorativa: el nombre accesible del botón no cambia.
    expect(img?.getAttribute('alt')).toBe('');
    // Si la URL firmada vence, vuelven las iniciales.
    if (img) fireEvent.error(img);
    expect(button.querySelector('img')).toBeNull();
    expect(button.textContent).toContain('AP');
  });

  it('keeps the initials with an older API that does not send photoUrl', async () => {
    mockFetch([{ method: 'GET', path: '/candidate-auth/me', status: 200, body: session() }]);
    renderWithIntl(<CandidateMenu hint />);
    const button = await screen.findByRole('button', { name: /Ana\s*account menu/ });
    expect(button.querySelector('img')).toBeNull();
    expect(button.textContent).toContain('AP');
  });
});
