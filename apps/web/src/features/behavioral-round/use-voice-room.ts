'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { BehavioralSession } from '@/lib/voice/behavioral-session';
import { startMicrophone } from '@/lib/voice/microphone';
import { initialRoomState, roomReducer } from '@/lib/voice/room';
import type { SpeechOutput } from '@/lib/voice/speech-output';

/** Si el gateway no confirma el cierre tras "Terminar", se corta y se consulta el estado a la API. */
const FINISH_TIMEOUT_MS = 8_000;

/**
 * Estado de la sala de voz (reducer puro de room.ts) + la sesión de WebSocket activa.
 * Limpia micrófono y socket al desmontar y al ocultar la página (pagehide); al volver, la sala
 * muestra el corte y ofrece reconectar.
 */
export function useVoiceRoom(wsUrl: string) {
  const [state, dispatch] = useReducer(roomReducer, initialRoomState);
  const sessionRef = useRef<BehavioralSession | null>(null);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);

  const dropSession = useCallback(() => {
    if (!sessionRef.current) return;
    sessionRef.current.dispose();
    sessionRef.current = null;
    dispatch({ type: 'socket_closed' });
  }, []);

  const connect = useCallback(
    (ticket: string, output: SpeechOutput) => {
      sessionRef.current?.dispose();
      dispatch({ type: 'connect' });
      const session = new BehavioralSession({
        url: wsUrl,
        output,
        startMic: startMicrophone,
        onEvent: dispatch,
      });
      session.setMuted(mutedRef.current);
      sessionRef.current = session;
      session.start(ticket);
    },
    [wsUrl],
  );

  const finish = useCallback(() => {
    dispatch({ type: 'finish_requested' });
    sessionRef.current?.finish();
  }, []);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    sessionRef.current?.setMuted(next);
    setMuted(next);
  }, []);

  const micLevel = useCallback(() => sessionRef.current?.micLevel() ?? 0, []);

  // Reloj local entre los mensajes `time` del gateway.
  useEffect(() => {
    if (state.phase !== 'live') return;
    const id = window.setInterval(() => {
      dispatch({ type: 'tick' });
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [state.phase]);

  // Red de seguridad para "Terminar".
  useEffect(() => {
    if (!state.finishing) return;
    const id = window.setTimeout(dropSession, FINISH_TIMEOUT_MS);
    return () => {
      window.clearTimeout(id);
    };
  }, [state.finishing, dropSession]);

  // Al terminar (por cualquier motivo) la sesión ya no sirve: se suelta.
  useEffect(() => {
    if (state.phase === 'ended' && sessionRef.current) {
      const session = sessionRef.current;
      sessionRef.current = null;
      // Deja sonar la despedida antes de cerrar el audio del todo.
      const id = window.setTimeout(() => {
        session.dispose();
      }, 4_000);
      return () => {
        window.clearTimeout(id);
        session.dispose();
      };
    }
  }, [state.phase]);

  useEffect(() => {
    window.addEventListener('pagehide', dropSession);
    return () => {
      window.removeEventListener('pagehide', dropSession);
      sessionRef.current?.dispose();
      sessionRef.current = null;
    };
  }, [dropSession]);

  return { state, connect, finish, muted, toggleMute, micLevel };
}
