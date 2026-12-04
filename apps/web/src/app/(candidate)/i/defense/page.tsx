import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { publicEnv } from '@/env';
import { DefenseRoom } from '@/features/defense-room/defense-room';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('defense');
  return { title: t('metaTitle') };
}

/**
 * Defensa por voz (cookie hm_cs). Ruta estática: tiene prioridad sobre /i/[token]. Comparte el
 * gateway de voz con la ronda conductual (/v1/voice; el ticket viaja en el primer mensaje).
 * El nonce de la CSP (lo pone src/proxy.ts en x-nonce) se le pasa al editor para sus <style>.
 */
export default async function DefenseRoomPage() {
  const nonce = (await headers()).get('x-nonce') ?? '';
  return (
    <DefenseRoom
      wsUrl={`${publicEnv.NEXT_PUBLIC_VOICE_WS_URL.replace(/\/+$/, '')}/v1/voice`}
      avatarUrl={publicEnv.NEXT_PUBLIC_AVATAR_URL ?? null}
      nonce={nonce}
    />
  );
}
