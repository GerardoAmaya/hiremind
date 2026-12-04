import {
  demoLiveRoundLinkSchema,
  demoSessionInfoSchema,
  demoStartResponseSchema,
  type DemoLiveRoundLink,
  type DemoSessionInfo,
  type DemoStartRequest,
  type DemoStartResponse,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';

/** Endpoints del demo público (contrato F8, packages/shared/src/demo.ts). */
export function createDemoApi(client: ApiClient = apiClient) {
  return {
    /** Crea la empresa demo efímera e inicia sesión (cookies de siempre). Sin sesión previa. */
    start(body: DemoStartRequest): Promise<DemoStartResponse> {
      return client.json('/demo/start', {
        body,
        schema: demoStartResponseSchema,
        refreshOnUnauthorized: false,
      });
    },
    session(signal?: AbortSignal): Promise<DemoSessionInfo> {
      return client.json('/demo/session', { schema: demoSessionInfoSchema, signal });
    },
    /** Rota el magic link de la ronda en vivo (409 demo_live_round_used si ya se usó). */
    liveRoundLink(): Promise<DemoLiveRoundLink> {
      return client.json('/demo/live-round/link', {
        method: 'POST',
        schema: demoLiveRoundLinkSchema,
      });
    },
  };
}

export const demoApi = createDemoApi();
