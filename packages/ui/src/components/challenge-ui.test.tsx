import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CountdownClock } from './countdown-clock';
import { DifficultyTag } from './difficulty-tag';
import { EventTimeline } from './event-timeline';
import { GherkinSteps } from './gherkin-steps';
import { MethodChip } from './method-chip';
import { TerminalBlock } from './terminal-block';

afterEach(cleanup);

describe('TerminalBlock', () => {
  it('renders commands, status lines and raw output as a focusable log', () => {
    render(
      <TerminalBlock
        title="runner"
        label="Validation log"
        live
        liveLabel="LIVE"
        entries={[
          { id: '1', kind: 'command', text: 'generate --attempt 1' },
          { id: '2', kind: 'ok', text: 'reference', meta: '12 passed' },
          { id: '3', kind: 'fail', text: 'template' },
          { id: '4', kind: 'output', text: 'line one\nline two' },
        ]}
      />,
    );
    const log = screen.getByRole('log', { name: 'Validation log' });
    expect(log.getAttribute('tabindex')).toBe('0');
    expect(within(log).getByText('[ OK ]')).toBeTruthy();
    expect(within(log).getByText('[FAIL]')).toBeTruthy();
    expect(within(log).getByText('12 passed')).toBeTruthy();
    expect(log.querySelector('pre')?.textContent).toBe('line one\nline two');
    expect(screen.getByText('LIVE')).toBeTruthy();
  });

  it('hides the live marker when idle', () => {
    render(<TerminalBlock title="t" label="l" liveLabel="LIVE" entries={[]} />);
    expect(screen.queryByText('LIVE')).toBeNull();
  });
});

describe('challenge primitives', () => {
  it('typesets gherkin steps as a definition list with translated keywords', () => {
    render(
      <GherkinSteps
        criterionKey="AC-1"
        given="a cart"
        when="I add"
        then="it shows"
        keywords={{ given: 'Dado', when: 'Cuando', then: 'Entonces' }}
      />,
    );
    expect(screen.getByText('AC-1')).toBeTruthy();
    expect(screen.getByText('Dado').tagName).toBe('DT');
    expect(screen.getByText('it shows').tagName).toBe('DD');
  });

  it('labels difficulty and method with text, not only color', () => {
    render(
      <>
        <DifficultyTag level={2} label="Medium" />
        <MethodChip method="DELETE" />
      </>,
    );
    expect(screen.getByText('Medium')).toBeTruthy();
    expect(screen.getByText('DELETE')).toBeTruthy();
  });

  it('shows the empty text or the events with their flag', () => {
    const { rerender } = render(<EventTimeline label="Pushes" emptyText="None yet" events={[]} />);
    expect(screen.getByText('None yet')).toBeTruthy();
    rerender(
      <EventTimeline
        label="Pushes"
        emptyText="None yet"
        events={[
          {
            id: 'a',
            time: '10:01',
            dateTime: '2026-12-03T10:01:00.000Z',
            title: 'abc1234',
            flag: 'LATE',
            tone: 'fail',
          },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: 'Pushes' });
    expect(within(list).getByText('LATE')).toBeTruthy();
    expect(list.querySelector('time')?.getAttribute('datetime')).toBe('2026-12-03T10:01:00.000Z');
  });

  it('renders the large countdown variant', () => {
    render(<CountdownClock seconds={3600} size="xl" label="Time left" />);
    const timer = screen.getByRole('timer', { name: 'Time left' });
    expect(timer.textContent).toBe('60:00');
    expect(timer.className).toContain('text-6xl');
  });
});
