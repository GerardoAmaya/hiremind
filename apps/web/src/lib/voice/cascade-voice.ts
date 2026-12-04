import type { BrowserTts } from './browser-tts';
import type { SpeechOutput } from './speech-output';

/**
 * F7 · Voz del entrevistador en modo cascada con TTS del navegador: encola las frases `speak` del
 * gateway, mueve la boca del avatar palabra por palabra (aproximación: TalkingHead no recibe
 * audio en este modo) y avisa cuándo empieza y termina de sonar todo (`playback`), para que el
 * gateway sepa cuándo el entrevistador terminó de hablar de verdad.
 */
export class CascadeVoice {
  private pending = 0;

  constructor(
    private readonly tts: BrowserTts,
    private readonly output: SpeechOutput,
    private readonly onPlayback: (event: 'start' | 'end') => void,
  ) {}

  speak(text: string): void {
    this.pending++;
    if (this.pending === 1) this.onPlayback('start');
    this.tts.speak(text, {
      onWord: (word, ms) => {
        this.output.articulate?.(word, ms);
      },
      onEnd: () => {
        this.pending = Math.max(0, this.pending - 1);
        if (this.pending === 0) this.onPlayback('end');
      },
    });
  }

  /** El candidato interrumpió (o se cerró la sala): se calla sin avisar (el gateway ya lo sabe). */
  interrupt(): void {
    this.pending = 0;
    this.tts.cancel();
  }

  isSpeaking(): boolean {
    return this.pending > 0;
  }
}
