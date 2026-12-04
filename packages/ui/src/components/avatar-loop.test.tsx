import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AvatarLoop } from './avatar-loop';

type IoCallback = (entries: Pick<IntersectionObserverEntry, 'isIntersecting'>[]) => void;
let ioCallback: IoCallback | undefined;
let reduced = false;
const play = vi.fn(() => Promise.resolve());
const pause = vi.fn();

beforeEach(() => {
  ioCallback = undefined;
  reduced = false;
  play.mockClear();
  pause.mockClear();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: IoCallback) {
        ioCallback = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('reduce'),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  // jsdom no implementa la reproducción de medios.
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pause);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderLoop(onSpeakingChange = vi.fn()) {
  const view = render(
    <AvatarLoop
      webm="/a.webm"
      mp4="/a.mp4"
      poster="/a.webp"
      size={320}
      speaking={[[0.5, 4]]}
      onSpeakingChange={onSpeakingChange}
    />,
  );
  const video = view.container.querySelector('video');
  if (!video) throw new Error('no video');
  return { video, onSpeakingChange };
}

describe('AvatarLoop', () => {
  it('is a decorative, muted, lazy loop with both sources and fixed size', () => {
    const { video } = renderLoop();
    expect(video.getAttribute('aria-hidden')).toBe('true');
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.autoplay).toBe(false);
    expect(video.getAttribute('preload')).toBe('none');
    expect(video.getAttribute('poster')).toBe('/a.webp');
    expect(video.getAttribute('width')).toBe('320');
    expect(video.getAttribute('height')).toBe('320');
    const types = [...video.querySelectorAll('source')].map((s) => s.getAttribute('type'));
    expect(types).toEqual(['video/webm', 'video/mp4']);
  });

  it('plays only while visible', () => {
    renderLoop();
    expect(play).not.toHaveBeenCalled();
    act(() => {
      ioCallback?.([{ isIntersecting: true }]);
    });
    expect(play).toHaveBeenCalledTimes(1);
    act(() => {
      ioCallback?.([{ isIntersecting: false }]);
    });
    expect(pause).toHaveBeenCalled();
  });

  it('stays on the poster with prefers-reduced-motion', () => {
    reduced = true;
    renderLoop();
    expect(ioCallback).toBeUndefined();
    expect(play).not.toHaveBeenCalled();
  });

  it('reports when the loop is inside a speaking range', () => {
    const { video, onSpeakingChange } = renderLoop();
    Object.defineProperty(video, 'paused', { configurable: true, value: false });
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 1 });
    act(() => {
      video.dispatchEvent(new Event('timeupdate'));
    });
    expect(onSpeakingChange).toHaveBeenLastCalledWith(true);
    video.currentTime = 6;
    act(() => {
      video.dispatchEvent(new Event('timeupdate'));
    });
    expect(onSpeakingChange).toHaveBeenLastCalledWith(false);
  });
});
