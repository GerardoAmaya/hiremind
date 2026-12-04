// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ServerMessage } from '@hiremind/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  candidateHome,
  codeSnapshot,
  defenseStatus,
  evidenceSnapshot,
  HOSTILE,
  ticket,
} from '@/test/defense-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { DefenseRoom } from './defense-room';

const editorLoaded = vi.hoisted(() => vi.fn());

// El editor real (CodeMirror) corre en jsdom; solo se espía cuándo se carga su módulo.
vi.mock('@hiremind/ui/code-view', async (importOriginal) => {
  editorLoaded();
  return importOriginal();
});
// La prueba de equipo (micrófono real) se reemplaza por su botón de empezar.
vi.mock('@/features/voice-room/precheck', () => ({
  Precheck: ({ onStart }: { onStart: () => void }) => (
    <button type="button" onClick={onStart}>
      Start interview
    </button>
  ),
}));
vi.mock('@/lib/voice/speech-output', () => ({
  PcmPlayer: class {
    start() {
      return Promise.resolve();
    }
    push() {}
    interrupt() {}
    endTurn() {}
    cue() {}
    level() {
      return 0;
    }
    dispose() {}
  },
  supportsWebGL: () => false,
  TalkingHeadOutput: { create: () => Promise.reject(new Error('no webgl')) },
}));
vi.mock('@/lib/voice/microphone', () => ({
  startMicrophone: () => Promise.resolve({ stop() {} }),
}));

/** WebSocket falso: el test abre la conexión y empuja mensajes del gateway. */
class FakeSocket {
  static last: FakeSocket | null = null;
  binaryType = 'blob';
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  readonly sent: unknown[] = [];
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  send(data: unknown) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }
  push(message: ServerMessage) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: reduce && query.includes('reduce'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
}

function routes(mode: 'code' | 'evidence' = 'code') {
  return mockFetch([
    { method: 'GET', path: '/candidate/interview', status: 200, body: candidateHome() },
    { method: 'GET', path: '/candidate/defense', status: 200, body: defenseStatus({ mode }) },
    { method: 'POST', path: '/candidate/rounds/defense/ticket', status: 200, body: ticket },
    {
      method: 'GET',
      path: '/candidate/defense/snapshot',
      status: 200,
      body: mode === 'code' ? codeSnapshot(`\n// ${HOSTILE}`) : evidenceSnapshot(),
    },
  ]);
}

/** Pantalla de preparación -> empezar -> gateway listo. Devuelve el socket. */
async function enterCall(): Promise<FakeSocket> {
  renderWithIntl(<DefenseRoom wsUrl="ws://voice.test/v1/voice" avatarUrl={null} nonce="n0nce" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Start interview' }));
  await waitFor(() => {
    expect(FakeSocket.last).not.toBeNull();
  });
  const socket = FakeSocket.last as FakeSocket;
  act(() => {
    socket.open();
    socket.push({ type: 'ready', sessionId: 's1', language: 'en', remainingSeconds: 720 });
  });
  return socket;
}

function pointedLines(): string[] {
  return [...document.querySelectorAll('.cm-line[data-hm-pointed]')].map((n) => n.textContent);
}

// jsdom no mide texto ni pinta canvas: lo justo para que CodeMirror y el orbe 2D no fallen.
beforeAll(() => {
  const emptyRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getClientRects = emptyRects;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  HTMLCanvasElement.prototype.getContext = (() => null) as HTMLCanvasElement['getContext'];
});

beforeEach(() => {
  FakeSocket.last = null;
  editorLoaded.mockClear();
  vi.stubGlobal('WebSocket', FakeSocket);
  stubReducedMotion(false);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DefenseRoom · ready screen', () => {
  it('explains the 12-minute defense and who they will talk to', async () => {
    routes();
    renderWithIntl(<DefenseRoom wsUrl="ws://voice.test/v1/voice" avatarUrl={null} nonce="n" />);
    expect(
      await screen.findByRole('heading', {
        name: 'A 12-minute conversation about your own work.',
      }),
    ).toBeTruthy();
    expect(screen.getByText(/You'll talk by voice with Marta \(Tech lead\)/)).toBeTruthy();
    expect(screen.getByText(/they'll highlight them for you/)).toBeTruthy();
  });

  it('does not load the editor until the call shows code', async () => {
    routes();
    renderWithIntl(<DefenseRoom wsUrl="ws://voice.test/v1/voice" avatarUrl={null} nonce="n" />);
    await screen.findByRole('button', { name: 'Start interview' });
    expect(editorLoaded).not.toHaveBeenCalled();
    cleanup();

    const fetch = routes();
    await enterCall();
    await screen.findByRole('tab', { name: /service\.ts/ });
    await waitFor(() => {
      expect(editorLoaded).toHaveBeenCalledTimes(1);
    });
    expect(callsTo(fetch, 'GET', '/candidate/defense/snapshot')).toBe(1);
  });

  it('says the defense is being prepared and offers no way in', async () => {
    mockFetch([
      { method: 'GET', path: '/candidate/interview', status: 200, body: candidateHome() },
      {
        method: 'GET',
        path: '/candidate/defense',
        status: 200,
        body: defenseStatus({ state: 'PREPARING' }),
      },
    ]);
    renderWithIntl(<DefenseRoom wsUrl="ws://voice.test/v1/voice" avatarUrl={null} nonce="n" />);
    expect(await screen.findByText('Your defense is being prepared.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start interview' })).toBeNull();
  });
});

describe('DefenseRoom · editor that follows the interviewer', () => {
  it('opens the file, bands the lines and announces show_code', async () => {
    routes();
    const socket = await enterCall();
    const serviceTab = await screen.findByRole('tab', { name: /service\.ts/ });
    expect(serviceTab.getAttribute('aria-selected')).toBe('true');

    act(() => {
      socket.push({
        type: 'show_code',
        questionId: 'q2',
        path: 'src/users/repo.ts',
        startLine: 2,
        endLine: 3,
        atMs: 61_000,
      });
    });

    expect(screen.getByRole('tab', { name: /repo\.ts/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(
      screen.getByText('The interviewer is pointing at src/users/repo.ts, lines 2-3.'),
    ).toBeTruthy();
    expect(screen.getByText('The interviewer is pointing here')).toBeTruthy();
    await waitFor(() => {
      expect(pointedLines()).toEqual([
        'export const repo = {',
        '  insert(user) { users.set(user.id, user); return user; },',
      ]);
    });
    // Con movimiento permitido, la banda barre una vez.
    expect(document.querySelector('[class*="hm-code-band-sweep"]')).not.toBeNull();
  });

  it('lets the candidate browse and come back to the highlighted lines', async () => {
    routes();
    const socket = await enterCall();
    await screen.findByRole('tab', { name: /service\.ts/ });
    act(() => {
      socket.push({
        type: 'show_code',
        questionId: 'q1',
        path: 'src/users/service.ts',
        startLine: 5,
        endLine: 5,
        atMs: 1_000,
      });
    });
    await waitFor(() => {
      expect(pointedLines()).toEqual(['  return repo.insert(input);']);
    });
    expect(screen.queryByRole('button', { name: 'Back to highlighted' })).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'repo.ts' }));
    expect(screen.getByRole('tab', { name: 'repo.ts' }).getAttribute('aria-selected')).toBe('true');
    await waitFor(() => {
      expect(pointedLines()).toEqual([]);
    });
    expect(screen.getByText('The interviewer is pointing at')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Back to highlighted' }));
    expect(screen.getByRole('tab', { name: /service\.ts/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    await waitFor(() => {
      expect(pointedLines()).toEqual(['  return repo.insert(input);']);
    });
    expect(screen.queryByRole('button', { name: 'Back to highlighted' })).toBeNull();
  });

  it('keeps the band static under prefers-reduced-motion', async () => {
    stubReducedMotion(true);
    routes();
    const socket = await enterCall();
    await screen.findByRole('tab', { name: /service\.ts/ });
    act(() => {
      socket.push({
        type: 'show_code',
        questionId: 'q1',
        path: 'src/users/service.ts',
        startLine: 3,
        endLine: 4,
        atMs: 1_000,
      });
    });
    await waitFor(() => {
      expect(pointedLines()).toHaveLength(2);
    });
    expect(document.querySelector('.hm-code-band')).not.toBeNull();
    expect(document.querySelector('[class*="hm-code-band-sweep"]')).toBeNull();
  });

  it('ignores highlights of files outside the snapshot', async () => {
    routes();
    const socket = await enterCall();
    await screen.findByRole('tab', { name: /service\.ts/ });
    act(() => {
      socket.push({
        type: 'show_code',
        questionId: 'q1',
        path: 'src/secret.ts',
        startLine: 1,
        endLine: 1,
        atMs: 1_000,
      });
    });
    expect(screen.queryByText(/pointing at src\/secret\.ts/)).toBeNull();
    expect(screen.getByText('Read-only · browse freely')).toBeTruthy();
  });

  it('renders hostile code as inert text', async () => {
    routes();
    await enterCall();
    await screen.findByRole('tab', { name: /service\.ts/ });
    await waitFor(() => {
      expect(document.querySelector('.cm-content')?.textContent).toContain(HOSTILE);
    });
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('.cm-content script')).toBeNull();
  });
});

describe('DefenseRoom · evidence mode', () => {
  it('opens and bands the referenced section on show_evidence', async () => {
    routes('evidence');
    const socket = await enterCall();
    await screen.findByRole('tab', { name: 'Story 1' });
    act(() => {
      socket.push({ type: 'show_evidence', questionId: 'q1', ref: 'mvp', atMs: 5_000 });
    });
    expect(screen.getByRole('tab', { name: /MVP scope/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByText('The interviewer is pointing at the section MVP scope.')).toBeTruthy();
    const body = document.querySelector('[data-ref="mvp"]');
    expect(body?.getAttribute('data-pointed')).toBe('true');
    expect(body?.className).toContain('hm-code-band');
    // La entrega del candidato se pinta como texto.
    expect(body?.textContent).toContain(HOSTILE);
    expect(document.querySelector('img')).toBeNull();
    expect(editorLoaded).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('tab', { name: 'Story 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to highlighted' }));
    expect(screen.getByRole('tab', { name: /MVP scope/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });
});
