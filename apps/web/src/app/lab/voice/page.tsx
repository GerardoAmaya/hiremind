import type { Metadata } from 'next';
import { connection } from 'next/server';
import { publicEnv } from '@/env';
import { VoiceLab } from '@/features/voice-lab/voice-lab';

export const metadata: Metadata = { title: 'Voice Lab' };

export default async function VoiceLabPage() {
  await connection();
  return (
    <VoiceLab
      wsUrl={`${publicEnv.NEXT_PUBLIC_VOICE_WS_URL}/v1/voice`}
      avatarUrl={publicEnv.NEXT_PUBLIC_AVATAR_URL ?? null}
    />
  );
}
