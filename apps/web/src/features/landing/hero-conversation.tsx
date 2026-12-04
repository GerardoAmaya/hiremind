'use client';

import { useCallback, useMemo, useState } from 'react';
import { cn, HudFrame, StatusChip } from '@hiremind/ui';
import { LuciaLoop } from './lucia-loop';

/**
 * Tramos del bucle de 8 s (ver lucia-loop): Lucía dice la pregunta con la boca entre 0.35 y
 * ~4.2 s; después escucha y asiente mientras "llega" la respuesta de la candidata.
 */
const QUESTION_SPAN = [0.35, 4.2] as const;
const ANSWER_SPAN = [4.6, 7.6] as const;

/**
 * Cuántas palabras van dichas en el instante t: el tramo se reparte según el largo de cada
 * palabra (las largas tardan más en pronunciarse), así el texto sigue a la boca.
 */
export function wordsSpoken(words: readonly string[], span: readonly [number, number], t: number) {
  if (t < span[0]) return 0;
  if (t >= span[1]) return words.length;
  const weights = words.map((w) => w.length + 2);
  const total = weights.reduce((a, b) => a + b, 0);
  const elapsed = ((t - span[0]) / (span[1] - span[0])) * total;
  let acc = 0;
  for (let i = 0; i < words.length; i++) {
    // La palabra aparece cuando empieza a decirse.
    if (acc > elapsed) return i;
    acc += weights[i] ?? 0;
  }
  return words.length;
}

/** Texto que se "dice" palabra a palabra; las que faltan ocupan su lugar (sin saltos de layout). */
function SpokenText({ words, shown }: { words: readonly string[]; shown: number }) {
  return (
    <>
      {words.map((word, i) => (
        <span
          // Las palabras se repiten en el mismo orden en cada vuelta: el índice es estable.
          key={i}
          className={cn(
            'transition-opacity duration-200 ease-hm-out',
            i < shown ? 'opacity-100' : 'opacity-0',
          )}
        >
          {word}
          {i < words.length - 1 ? ' ' : ''}
        </span>
      ))}
    </>
  );
}

const STAR = ['s', 't', 'a', 'r'] as const;
type StarKey = (typeof STAR)[number];
/**
 * Fracción de la respuesta en la que cada parte del STAR queda dicha ("Teníamos un pago
 * duplicado…" = situación; "pausé la HU" = tarea; "armé el rollback" = acción). El resultado
 * nunca llega: la frase se corta y Lucía tiene que repreguntar, como en una entrevista real.
 */
const STAR_AT: Record<StarKey, number | null> = { s: 0.45, t: 0.7, a: 0.95, r: null };

export type HeroLabels = Record<
  | 'live'
  | 'room'
  | 'interviewer'
  | 'question'
  | 'candidate'
  | 'answer'
  | 'starTitle'
  | 'starCaptured'
  | 'starListening'
  | 'starMissing'
  | 'starFollowUp'
  | 'starNote'
  | StarKey,
  string
>;

/**
 * Consola del hero: el video de Lucía marca el reloj; su pregunta y la respuesta de la candidata
 * aparecen palabra por palabra al ritmo del bucle, y el panel STAR marca cada parte cuando se
 * dice. Sin video (póster, pausa o movimiento reducido) se ve todo completo y estático.
 */
export function HeroConversation({ labels }: { labels: HeroLabels }) {
  const questionWords = useMemo(() => labels.question.split(/\s+/), [labels.question]);
  const answerWords = useMemo(() => labels.answer.split(/\s+/), [labels.answer]);
  const [shown, setShown] = useState<{ q: number; a: number } | null>(null);

  const onTime = useCallback(
    (t: number | null) => {
      const next =
        t === null
          ? null
          : {
              q: wordsSpoken(questionWords, QUESTION_SPAN, t),
              a: wordsSpoken(answerWords, ANSWER_SPAN, t),
            };
      // Solo re-renderiza cuando cambia el número de palabras visibles.
      setShown((prev) =>
        prev === next || (prev && next && prev.q === next.q && prev.a === next.a) ? prev : next,
      );
    },
    [questionWords, answerWords],
  );

  const animating = shown !== null;
  const q = shown ? shown.q : questionWords.length;
  const a = shown ? shown.a : answerWords.length;
  const answered = a / answerWords.length;
  // El resultado "falta" cuando ya terminó la respuesta (o siempre, en la vista estática).
  const answerDone = a === answerWords.length;

  return (
    <div className="space-y-3">
      <HudFrame className="p-5">
        <div className="flex items-center justify-between">
          <span className="label-mono text-text-3">{labels.room}</span>
          <StatusChip tone="fail" label={labels.live} live />
        </div>
        <div className="mt-5 grid grid-cols-[5rem_minmax(0,1fr)] gap-4">
          <LuciaLoop bars={9} frameClassName="w-20" onTime={onTime} />
          <div className="space-y-3 text-sm">
            <p className="border-l-2 border-amber pl-3">
              <span className="label-mono block text-amber-text">{labels.interviewer}</span>
              <SpokenText words={questionWords} shown={q} />
            </p>
            <p
              className={cn(
                'border-l-2 border-candidate pl-3 text-text-2 transition-opacity duration-300',
                animating && a === 0 ? 'opacity-40' : 'opacity-100',
              )}
            >
              <span className="label-mono block text-candidate">{labels.candidate}</span>
              <SpokenText words={answerWords} shown={a} />
            </p>
          </div>
        </div>
      </HudFrame>
      <div className="border border-border bg-panel p-4">
        <p className="label-mono text-text-3">{labels.starTitle}</p>
        <ul className="mt-3 grid grid-cols-4 gap-2">
          {STAR.map((key) => {
            const at = STAR_AT[key];
            const captured = at !== null && answered >= at;
            const missing = at === null && answerDone;
            return (
              <li
                key={key}
                className={cn(
                  'border px-2 py-2 transition-colors duration-300',
                  captured
                    ? 'border-candidate bg-candidate/10'
                    : missing
                      ? 'border-amber bg-amber/10'
                      : 'border-border',
                )}
              >
                <span
                  className={cn(
                    'block font-condensed text-lg font-semibold leading-none',
                    captured ? 'text-candidate' : missing ? 'text-amber-text' : 'text-text-3',
                  )}
                >
                  {key.toUpperCase()}
                </span>
                <span className="mt-1 block truncate text-xs text-text-2">{labels[key]}</span>
                <span
                  className={cn(
                    'label-mono mt-1 block truncate text-[0.625rem]',
                    captured ? 'text-candidate' : missing ? 'text-amber-text' : 'text-text-3',
                  )}
                >
                  {captured
                    ? labels.starCaptured
                    : missing
                      ? labels.starMissing
                      : labels.starListening}
                </span>
              </li>
            );
          })}
        </ul>
        <p
          className={cn(
            'mt-3 font-mono text-xs transition-opacity duration-300',
            answerDone ? 'text-amber-text opacity-100' : 'opacity-0',
          )}
        >
          → {labels.starFollowUp}
        </p>
        <p className="mt-1 text-xs text-text-3">{labels.starNote}</p>
      </div>
    </div>
  );
}
