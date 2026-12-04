'use client';

import { useCallback, useRef, useState } from 'react';
import type { PersonaPublic, ServerMessage, VoiceTicketResponse } from '@hiremind/shared';
import { ticketErrorKind, type TicketErrorKind } from '@/lib/api/behavioral';
import { PcmPlayer, type SpeechOutput } from '@/lib/voice/speech-output';
import { useVoiceRoom } from './use-voice-room';

/**
 * Arranque de una llamada de voz (ronda conductual o defensa): prepara la salida de audio dentro
 * del gesto del usuario, pide el ticket con `requestTicket` y abre el gateway. Devuelve la sala
 * (useVoiceRoom) más el estado del arranque. `start` resuelve a 'session' si el link venció.
 */
export function useVoiceCall({
  wsUrl,
  requestTicket,
  onServerMessage,
}: {
  wsUrl: string;
  requestTicket: () => Promise<VoiceTicketResponse>;
  onServerMessage?: (message: ServerMessage) => void;
}) {
  const room = useVoiceRoom(wsUrl, onServerMessage);
  const outputRef = useRef<SpeechOutput | null>(null);
  const [starting, setStarting] = useState(false);
  const [ticketError, setTicketError] = useState<TicketErrorKind | null>(null);
  const [persona, setPersona] = useState<PersonaPublic | null>(null);
  const { connect } = room;

  const start = useCallback(async (): Promise<'started' | 'session' | 'failed'> => {
    setStarting(true);
    setTicketError(null);
    try {
      // Dentro del gesto del usuario: el navegador deja reanudar el audio.
      outputRef.current ??= new PcmPlayer();
      const output = outputRef.current;
      await output.start();
      const ticket = await requestTicket();
      setPersona(ticket.persona);
      connect(ticket.ticket, output);
      return 'started';
    } catch (error) {
      const kind = ticketErrorKind(error);
      if (kind === 'session') return 'session';
      setTicketError(kind);
      return 'failed';
    } finally {
      setStarting(false);
    }
  }, [connect, requestTicket]);

  return { room, outputRef, start, starting, ticketError, persona };
}
