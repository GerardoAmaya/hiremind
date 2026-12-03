import type { ReactNode } from 'react';
import { cn } from '../cn';

export type TimelineTone = 'neutral' | 'candidate' | 'amber' | 'pass' | 'fail';

export interface TimelineEvent {
  readonly id: string;
  /** Hora ya formateada (mono, tabular). */
  readonly time: string;
  /** Valor ISO para <time dateTime>. */
  readonly dateTime: string;
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  /** Bandera textual a la derecha ("TARDE"): el color nunca va solo. */
  readonly flag?: string | undefined;
  readonly tone?: TimelineTone | undefined;
}

export interface EventTimelineProps {
  readonly events: readonly TimelineEvent[];
  readonly label: string;
  /** Texto cuando todavía no hay eventos. */
  readonly emptyText: string;
  readonly className?: string | undefined;
}

const node: Record<TimelineTone, string> = {
  neutral: 'border-text-3 bg-panel',
  candidate: 'border-candidate bg-candidate',
  amber: 'border-amber bg-amber',
  pass: 'border-pass bg-pass',
  fail: 'border-fail bg-panel',
};

const flagTone: Record<TimelineTone, string> = {
  neutral: 'border-border text-text-2',
  candidate: 'border-candidate/60 text-candidate',
  amber: 'border-amber/60 text-amber-text',
  pass: 'border-pass/60 text-pass',
  fail: 'border-fail/60 text-fail',
};

/** Línea de tiempo vertical (pushes recibidos, eventos de un proceso). El orden lo decide quien la usa. */
export function EventTimeline({ events, label, emptyText, className }: EventTimelineProps) {
  if (events.length === 0) {
    return (
      <p
        className={cn(
          'border border-dashed border-border px-4 py-5 text-sm text-text-3',
          className,
        )}
      >
        {emptyText}
      </p>
    );
  }
  return (
    <ol aria-label={label} className={cn('relative', className)}>
      {events.map((event, index) => {
        const tone = event.tone ?? 'neutral';
        return (
          <li
            key={event.id}
            className="relative grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 pb-4 last:pb-0"
          >
            {index < events.length - 1 ? (
              <span
                aria-hidden
                className="absolute bottom-0 left-[0.4375rem] top-4 w-px bg-border"
              />
            ) : null}
            <span aria-hidden className={cn('mt-1.5 size-2.5 border-2', node[tone])} />
            <div className="min-w-0 space-y-1 animate-hm-rise">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">{event.title}</div>
                <span className="flex items-center gap-2">
                  {event.flag ? (
                    <span
                      className={cn(
                        'label-mono inline-flex h-5 items-center border px-1.5 leading-none',
                        flagTone[tone],
                      )}
                    >
                      {event.flag}
                    </span>
                  ) : null}
                  <time
                    dateTime={event.dateTime}
                    className="font-mono text-xs tabular-nums text-text-3"
                  >
                    {event.time}
                  </time>
                </span>
              </div>
              {event.detail ? <div className="text-sm text-text-2">{event.detail}</div> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
