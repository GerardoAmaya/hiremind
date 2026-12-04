'use client';

import { useCallback, useMemo, useState } from 'react';
import { cn, HudFrame, StatusChip } from '@hiremind/ui';
import { LuciaLoop } from './lucia-loop';

/**
 * Tramos del bucle de 10 s (ver lucia-loop): Lucía dice la pregunta con calma entre 0.35 y
 * ~6 s; después escucha y asiente mientras "llega" la respuesta de la candidata.
 */
const QUESTION_SPAN = [0.35, 6.0] as const;
const ANSWER_SPAN = [6.3, 9.6] as const;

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
export function SpokenText({ words, shown }: { words: readonly string[]; shown: number }) {
  return (
    <>
      {words.map((word, i) => (
        <span
          // Las palabras se repiten en el mismo orden en cada vuelta: el índice es estable.
          key={i}
          // Sin fundido: como subtítulos en vivo, y axe nunca mide una palabra a medio aparecer.
          className={i < shown ? 'opacity-100' : 'opacity-0'}
        >
          {word}
          {i < words.length - 1 ? ' ' : ''}
        </span>
      ))}
    </>
  );
}

/**
 * Pregunta de Lucía y respuesta de la candidata palabra por palabra, al reloj del video (pásale
 * `onTime` a LuciaLoop). Sin video (póster, pausa o movimiento reducido) todo queda visible.
 * `finished` se enciende la primera vez que termina la respuesta y ya no se apaga.
 */
export function useSpokenLines(question: string, answer: string) {
  const questionWords = useMemo(() => question.split(/\s+/), [question]);
  const answerWords = useMemo(() => answer.split(/\s+/), [answer]);
  const [shown, setShown] = useState<{ q: number; a: number } | null>(null);
  const [finished, setFinished] = useState(false);

  const onTime = useCallback(
    (t: number | null) => {
      if (t !== null && t >= ANSWER_SPAN[1]) setFinished(true);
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

  return {
    onTime,
    questionWords,
    answerWords,
    q: shown ? shown.q : questionWords.length,
    a: shown ? shown.a : answerWords.length,
    finished,
  };
}

/**
 * Notas que Lucía va tomando y en qué fracción de la respuesta quedan dichas ("Teníamos un pago
 * duplicado…" = contexto; "pausé la HU" = decisión; "armé el rollback" = plan). El resultado
 * nunca llega: la frase se corta y la última nota avisa que lo va a repreguntar.
 */
const NOTES = [
  { key: 'note1', at: 0.45 },
  { key: 'note2', at: 0.7 },
  { key: 'note3', at: 0.95 },
] as const;

export type HeroLabels = Record<
  | 'live'
  | 'room'
  | 'interviewer'
  | 'question'
  | 'candidate'
  | 'answer'
  | 'notesTitle'
  | 'note1'
  | 'note2'
  | 'note3'
  | 'noteMissing'
  | 'notesFooter',
  string
>;

/**
 * Consola del hero: el video de Lucía marca el reloj; su pregunta y la respuesta de la candidata
 * aparecen palabra por palabra al ritmo del bucle, y las notas de Lucía aparecen cuando la
 * candidata dice cada parte. Sin video (póster, pausa o movimiento reducido) se ve todo completo y estático.
 */
export function HeroConversation({ labels }: { labels: HeroLabels }) {
  const { onTime, questionWords, answerWords, q, a, finished } = useSpokenLines(
    labels.question,
    labels.answer,
  );
  // Las notas se quedan fijas una vez que salieron todas: no se borran en cada vuelta del video.
  const notesKept = finished;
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
            {/* Sin atenuar la etiqueta: las palabras ya esperan ocultas y el contraste se mantiene AA. */}
            <p className="border-l-2 border-candidate pl-3 text-text-2">
              <span className="label-mono block text-candidate">{labels.candidate}</span>
              <SpokenText words={answerWords} shown={a} />
            </p>
          </div>
        </div>
      </HudFrame>
      <div className="border border-border bg-panel p-4">
        <p className="label-mono text-text-3">{labels.notesTitle}</p>
        <ul className="mt-3 space-y-2 text-sm">
          {NOTES.map(({ key, at }) => (
            <Note key={key} visible={notesKept || answered >= at} tone="good">
              {labels[key]}
            </Note>
          ))}
          <Note visible={notesKept || answerDone} tone="ask">
            {labels.noteMissing}
          </Note>
        </ul>
        <p className="mt-3 text-xs text-text-3">{labels.notesFooter}</p>
      </div>
    </div>
  );
}

/** Una nota de Lucía: entra con un fundido corto; mientras no toca, ocupa su lugar sin verse. */
function Note({
  visible,
  tone,
  children,
}: {
  visible: boolean;
  tone: 'good' | 'ask';
  children: string;
}) {
  return (
    <li
      className={cn(
        'flex gap-2 transition-[opacity,transform] duration-300 ease-hm-out motion-reduce:transition-none',
        visible ? 'translate-y-0 opacity-100' : 'translate-y-1 opacity-0',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'font-mono leading-5',
          tone === 'good' ? 'text-candidate' : 'text-amber-text',
        )}
      >
        {tone === 'good' ? '+' : '?'}
      </span>
      <span className={tone === 'good' ? 'text-text-2' : 'text-amber-text'}>{children}</span>
    </li>
  );
}
