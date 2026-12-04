import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { publicEnv } from '@/env';
import { TechnicalRoom } from '@/features/technical-room/technical-room';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('technicalRoom');
  return { title: t('metaTitle') };
}

/**
 * Entrevista técnica por voz (cookie hm_cs; modo TECHNICAL_INTERVIEW). Ruta estática: tiene
 * prioridad sobre /i/[token]. Comparte el gateway de voz con las demás rondas (/v1/voice; el
 * ticket viaja en el primer mensaje).
 */
export default function TechnicalRoomPage() {
  return (
    <TechnicalRoom
      wsUrl={`${publicEnv.NEXT_PUBLIC_VOICE_WS_URL.replace(/\/+$/, '')}/v1/voice`}
      avatarUrl={publicEnv.NEXT_PUBLIC_AVATAR_URL ?? null}
    />
  );
}
