'use client';

import type { BehavioralRoundDetail } from '@hiremind/shared';
import { usePolledResource } from '@/features/shell/use-polled-resource';
import { behavioralApi } from '@/lib/api/behavioral';
import type { ApiErrorCode } from '@/lib/api/errors';
import { nextPollDelay, shouldPoll } from '@/lib/behavioral/detail';

export type DetailState =
  | { readonly status: 'loading' }
  | { readonly status: 'missing' }
  | { readonly status: 'error'; readonly code: ApiErrorCode }
  | {
      readonly status: 'ready';
      readonly detail: BehavioralRoundDetail;
      readonly refreshing: boolean;
    };

/**
 * Detalle de la ronda conductual con sondeo: mientras la ronda está en curso, cerrada sin evaluar o
 * evaluando, se vuelve a pedir con retroceso (3 s -> 30 s); se detiene en EVALUATED o FAILED.
 * Con la pestaña oculta no se consulta (se retoma al volver).
 */
export function useBehavioralDetail(orgId: string, interviewId: string) {
  const { state, reload } = usePolledResource(
    (signal) => behavioralApi.detail(orgId, interviewId, signal),
    (detail, attempt) => (shouldPoll(detail.status) ? nextPollDelay(attempt, detail.status) : null),
    [orgId, interviewId],
  );
  const mapped: DetailState =
    state.status === 'ready'
      ? { status: 'ready', detail: state.data, refreshing: state.refreshing }
      : state;
  return { state: mapped, reload };
}
