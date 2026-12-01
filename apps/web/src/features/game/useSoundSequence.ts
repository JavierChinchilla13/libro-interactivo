import type { PublicGameScene } from '@libro/shared';
import { useEffect, useState } from 'react';
import { useGameAudio } from './GameAudio';

/** El sonido provisional de una opción, según su id: así no cambia aunque las opciones salgan en otro orden. */
export function toneOf(choiceId: string): number {
  const number = Number(choiceId);
  if (Number.isInteger(number) && number > 0) return (number - 1) % 3;
  return [...choiceId].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 3;
}

/**
 * Decisión por sonido: hace sonar, uno detrás de otro y en el orden de las opciones, el de cada una; la secuencia
 * termina cuando salen las opciones. Devuelve cuántos sonidos han empezado ya (para ir escribiendo sus subtítulos). Si
 * la escena se pinta tarde (al reanudar), sigue por donde va.
 */
export function useSoundSequence(
  choices: PublicGameScene['choices'],
  /** Cuándo, desde que llegó la respuesta, salen las opciones (ms). */
  optionsAt: number,
  receivedAt: number,
): number {
  const audio = useGameAudio();
  const [heard, setHeard] = useState(0);

  useEffect(() => {
    const total = choices.reduce((sum, choice) => sum + (choice.sound?.durationMs ?? 0), 0);
    if (total === 0) return;
    const elapsed = Date.now() - receivedAt;
    const timers: number[] = [];
    let start = optionsAt - total;
    choices.forEach((choice, index) => {
      const { sound } = choice;
      if (!sound) return;
      const end = start + sound.durationMs;
      const delay = Math.max(0, start - elapsed);
      const over = end <= elapsed;
      timers.push(
        window.setTimeout(() => {
          setHeard(index + 1);
          if (!over) audio.play({ kind: 'choice', tone: toneOf(choice.id), src: sound.src });
        }, delay),
      );
      start = end;
    });
    timers.push(window.setTimeout(() => audio.stop('choice'), Math.max(0, optionsAt - elapsed)));
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      audio.stop('choice');
    };
  }, [audio, choices, optionsAt, receivedAt]);

  return heard;
}
