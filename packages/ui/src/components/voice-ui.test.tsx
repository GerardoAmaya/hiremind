import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CheckRow } from './check-row';
import { ConversationStrip } from './conversation-strip';
import { CountdownClock, formatClock } from './countdown-clock';
import { ScoreReadout } from './score-readout';
import { SpeakerLine } from './speaker-line';

afterEach(cleanup);

describe('formatClock', () => {
  it('pads minutes and seconds and clamps negatives', () => {
    expect(formatClock(125)).toBe('02:05');
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(-4)).toBe('00:00');
    expect(formatClock(59.9)).toBe('00:59');
  });
});

describe('CountdownClock', () => {
  it('shows a placeholder until the time is known', () => {
    render(<CountdownClock seconds={null} label="Time left" />);
    expect(screen.getByRole('timer', { name: 'Time left' }).textContent).toBe('--:--');
  });

  it('adds a visible warning under the threshold', () => {
    const { rerender } = render(
      <CountdownClock seconds={61} label="Time left" warnLabel="Last minute" />,
    );
    expect(screen.queryByText('Last minute')).toBeNull();
    rerender(<CountdownClock seconds={60} label="Time left" warnLabel="Last minute" />);
    expect(screen.getByText('Last minute')).toBeTruthy();
  });
});

describe('SpeakerLine', () => {
  it('is a plain line without onSelect and a button with it', () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <SpeakerLine speaker="candidate" name="You">
        Hello
      </SpeakerLine>,
    );
    expect(screen.queryByRole('button')).toBeNull();
    rerender(
      <SpeakerLine speaker="interviewer" name="Lucía" active onSelect={onSelect} selectLabel="Play">
        Hi
      </SpeakerLine>,
    );
    const button = screen.getByRole('button', { name: 'Play' });
    expect(button.getAttribute('aria-current')).toBe('true');
    fireEvent.click(button);
    expect(onSelect).toHaveBeenCalledOnce();
  });
});

describe('CheckRow', () => {
  it('exposes the status as text for screen readers', () => {
    render(<CheckRow status="fail" statusLabel="Permission denied" title="Microphone" />);
    expect(screen.getByText(/Permission denied/)).toBeTruthy();
  });
});

describe('ScoreReadout', () => {
  it('shows the empty text and an empty meter without a score', () => {
    render(<ScoreReadout score={null} label="Score" emptyText="Pending" />);
    expect(screen.getByText('Pending')).toBeTruthy();
    expect(screen.getByRole('meter', { name: 'Score' }).getAttribute('aria-valuenow')).toBe('0');
  });

  it('rounds the score', () => {
    render(<ScoreReadout score={68.6} label="Score" emptyText="Pending" />);
    expect(screen.getByText('69')).toBeTruthy();
  });
});

describe('ConversationStrip', () => {
  const segments = [
    { startMs: 0, endMs: 4000, speaker: 'interviewer' as const },
    { startMs: 4500, endMs: 9000, speaker: 'candidate' as const },
  ];

  it('is a keyboard slider that seeks in 5 s steps and clamps', () => {
    const onSeek = vi.fn();
    render(
      <ConversationStrip
        segments={segments}
        durationMs={60_000}
        positionMs={2_000}
        onSeek={onSeek}
        label="Timeline"
      />,
    );
    const slider = screen.getByRole('slider', { name: 'Timeline' });
    expect(slider.getAttribute('aria-valuetext')).toBe('00:02 / 01:00');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onSeek).toHaveBeenLastCalledWith(7_000);
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(onSeek).toHaveBeenLastCalledWith(0);
    fireEvent.keyDown(slider, { key: 'End' });
    expect(onSeek).toHaveBeenLastCalledWith(60_000);
  });

  it('ignores input when disabled', () => {
    const onSeek = vi.fn();
    render(
      <ConversationStrip
        segments={segments}
        durationMs={60_000}
        positionMs={0}
        onSeek={onSeek}
        label="Timeline"
        disabled
      />,
    );
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowRight' });
    expect(onSeek).not.toHaveBeenCalled();
  });
});
