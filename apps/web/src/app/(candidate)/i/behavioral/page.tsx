import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { publicEnv } from '@/env';
import { BehavioralRound } from '@/features/behavioral-round/behavioral-round';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('behavioral');
  return { title: t('metaTitle') };
}

/**
 * Ronda conductual (cookie hm_cs). Ruta estática: tiene prioridad sobre /i/[token].
 * El WebSocket del gateway vive en /v1/voice; el ticket viaja en el primer mensaje, nunca en la URL.
 */
export default function BehavioralRoundPage() {
  return (
    <BehavioralRound
      wsUrl={`${publicEnv.NEXT_PUBLIC_VOICE_WS_URL.replace(/\/+$/, '')}/v1/voice`}
      avatarUrl={publicEnv.NEXT_PUBLIC_AVATAR_URL ?? null}
    />
  );
}
