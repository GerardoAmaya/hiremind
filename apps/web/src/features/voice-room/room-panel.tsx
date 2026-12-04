'use client';

import { motion, useReducedMotion } from 'motion/react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  cn,
  ConfirmDialog,
  Kbd,
  MonoLabel,
  SegmentedMeter,
  SpeakerLine,
  Tag,
} from '@hiremind/ui';
import type { Caption } from '@/lib/voice/captions';
import type { RoomState } from '@/lib/voice/room';
import { useLevel } from './use-level';

/**
 * Paso 2: subtítulos en vivo de ambos lados y controles (micrófono, silenciar, terminar).
 * Los subtítulos están siempre visibles; para lectores de pantalla solo se anuncian los textos
 * finales (los parciales cambian demasiado rápido para leerlos).
 */
export function RoomPanel({
  state,
  personaName,
  muted,
  onToggleMute,
  onFinish,
  micLevel,
}: {
  state: RoomState;
  personaName: string;
  muted: boolean;
  onToggleMute: () => void;
  onFinish: () => void;
  micLevel: () => number;
}) {
  const t = useTranslations('behavioral.room');
  const [confirming, setConfirming] = useState(false);
  const live = state.phase === 'live';
  const { level } = useLevel(micLevel, live && !muted);

  // Atajo M: silenciar / activar (no mientras se escribe ni con el diálogo abierto).
  useEffect(() => {
    if (!live || confirming) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      ) {
        return;
      }
      if (event.key.toLowerCase() === 'm') {
        event.preventDefault();
        onToggleMute();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [live, confirming, onToggleMute]);

  return (
    <section aria-label={t('label')} className="space-y-4">
      <Captions captions={state.captions} personaName={personaName} connecting={!live} />

      <div className="grid grid-cols-1 gap-4 border border-border bg-panel p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <MonoLabel className={muted ? 'text-amber-text' : 'text-candidate'}>
                {muted ? t('muted') : t('micOn')}
              </MonoLabel>
              {/* F7 · Gemini Live no está disponible: la ronda sigue con la cascada de respaldo. */}
              <span aria-live="polite">
                {state.engine === 'cascade' && (
                  <Tag tone="amber" title={t('backupVoiceHint')}>
                    {t('backupVoice')}
                  </Tag>
                )}
              </span>
            </span>
            <span className="hidden items-center gap-1.5 text-xs text-text-3 sm:flex">
              <Kbd>M</Kbd> {t('shortcutMute')}
            </span>
          </div>
          <SegmentedMeter
            label={t('micMeter')}
            value={muted ? 0 : level}
            tone={muted ? 'muted' : 'candidate'}
            segments={24}
          />
        </div>
        <div className="flex gap-3">
          <Button
            variant="outline"
            onClick={onToggleMute}
            aria-pressed={muted}
            aria-keyshortcuts="M"
            disabled={!live}
            className="flex-1 sm:flex-none"
          >
            {muted ? t('unmute') : t('mute')}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setConfirming(true);
            }}
            disabled={!live}
            loading={state.finishing}
            className="flex-1 sm:flex-none"
          >
            {state.finishing ? t('finishing') : t('finish')}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        tone="danger"
        title={t('confirmTitle')}
        confirmLabel={t('confirmFinish')}
        cancelLabel={t('confirmBack')}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={() => {
          setConfirming(false);
          onFinish();
        }}
      >
        {t('confirmBody', { persona: personaName })}
      </ConfirmDialog>
    </section>
  );
}

function Captions({
  captions,
  personaName,
  connecting,
}: {
  captions: readonly Caption[];
  personaName: string;
  connecting: boolean;
}) {
  const t = useTranslations('behavioral.room');
  const reduce = useReducedMotion() ?? false;
  const listRef = useRef<HTMLOListElement>(null);
  const lastFinal = [...captions].reverse().find((c) => c.final);

  // "Anclado" se decide al hacer scroll (antes de que llegue texto nuevo), no después:
  // un subtítulo largo o un scroll suave en curso ya no rompen el seguimiento.
  const pinnedRef = useRef(true);
  const onScroll = () => {
    const list = listRef.current;
    if (!list) return;
    pinnedRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
  };

  // Sigue el final de la conversación salvo que el candidato haya subido a leer.
  useEffect(() => {
    const list = listRef.current;
    if (!list || !pinnedRef.current) return;
    // Instantáneo: el smooth se pisa con cada parcial y deja la lista a medio camino.
    list.scrollTop = list.scrollHeight;
  }, [captions]);

  return (
    <div className="border border-border bg-panel">
      <div className="flex items-center justify-between border-b border-border px-4 py-2">
        <MonoLabel>{t('captions')}</MonoLabel>
        <MonoLabel className="text-text-3">{t('captionsHint')}</MonoLabel>
      </div>
      <ol
        ref={listRef}
        onScroll={onScroll}
        tabIndex={0}
        aria-label={t('captions')}
        className="h-56 overflow-y-auto py-2 sm:h-64"
      >
        {captions.length === 0 ? (
          <li className="px-4 py-2 text-sm text-text-3">
            {connecting ? t('captionsConnecting') : t('captionsEmpty')}
          </li>
        ) : null}
        {captions.map((caption) => (
          <motion.li
            key={caption.key}
            initial={reduce ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16 }}
          >
            <SpeakerLine
              speaker={caption.speaker}
              name={caption.speaker === 'candidate' ? t('you') : personaName}
              pending={!caption.final}
              className={cn('text-sm sm:text-base')}
            >
              {caption.text}
            </SpeakerLine>
          </motion.li>
        ))}
      </ol>
      <p aria-live="polite" className="sr-only">
        {lastFinal
          ? `${lastFinal.speaker === 'candidate' ? t('you') : personaName}: ${lastFinal.text}`
          : ''}
      </p>
    </div>
  );
}
