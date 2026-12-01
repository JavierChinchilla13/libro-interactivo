import type { Playing, SoundEngine, SoundRequest } from './soundManager';

/**
 * Audio del navegador. Los sonidos PROVISIONALES se sintetizan aquí con Web Audio (sin archivos, librerías ni material
 * con derechos); cuando la historia trae la dirección de un archivo, se reproduce ese archivo en su lugar.
 *
 * Reglas de la plataforma que se siguen (documentación de MDN, «Autoplay guide» y «Web Audio API best practices»): el
 * contexto se crea o se reanuda dentro de un gesto de la persona, y cada nodo de sonido se usa una sola vez.
 */

type Recipe = (synth: Synth) => void;

interface Synth {
  /** Un tono con subida y bajada de volumen (sin chasquidos) que puede deslizar de una frecuencia a otra. */
  tone: (
    type: OscillatorType,
    from: number,
    to: number,
    delay: number,
    length: number,
    volume: number,
  ) => void;
  /** Un golpe corto de ruido filtrado alrededor de una frecuencia. */
  noise: (frequency: number, length: number, volume: number) => void;
  /** Repite algo cada `ms` mientras el sonido siga. */
  every: (ms: number, beat: (count: number) => void) => void;
}

const SOUNDS: Record<'typing' | 'timer' | 'error' | 'escape', Recipe> = {
  typing: ({ every, noise }) => every(95, () => noise(2600, 0.018, 0.12)),
  timer: ({ every, tone }) =>
    every(500, (count) => {
      const pitch = count % 2 === 0 ? 1100 : 820;
      tone('sine', pitch, pitch, 0, 0.06, 0.16);
    }),
  error: ({ tone }) => {
    tone('square', 220, 196, 0, 0.28, 0.09);
    tone('square', 147, 98, 0.3, 0.5, 0.09);
  },
  escape: ({ tone }) => {
    [523.25, 659.25, 783.99, 1046.5].forEach((pitch, index) =>
      tone('sine', pitch, pitch, index * 0.14, 0.32, 0.15),
    );
  },
};

/** Los tres sonidos provisionales de una decisión por sonido: un zumbido, unos pasos y unas gotas. */
const CHOICE_SOUNDS: Recipe[] = [
  ({ every, tone }) => every(900, () => tone('sawtooth', 94, 88, 0, 0.95, 0.07)),
  ({ every, noise }) => every(480, () => noise(380, 0.09, 0.6)),
  ({ every, tone }) => every(620, () => tone('sine', 1500, 620, 0, 0.09, 0.2)),
];

function synthesize(context: AudioContext, recipe: Recipe): Playing {
  // Una salida propia por sonido: desconectarla lo calla del todo al instante.
  const output = context.createGain();
  output.connect(context.destination);
  const timers: number[] = [];
  const sources = new Set<AudioScheduledSourceNode>();

  const schedule = (source: AudioScheduledSourceNode, at: number, length: number) => {
    sources.add(source);
    source.onended = () => sources.delete(source);
    source.start(at);
    source.stop(at + length);
  };
  const envelope = (at: number, length: number, volume: number) => {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + Math.min(0.01, length / 4));
    gain.gain.linearRampToValueAtTime(0, at + length);
    gain.connect(output);
    return gain;
  };

  recipe({
    tone: (type, from, to, delay, length, volume) => {
      const at = context.currentTime + delay;
      const oscillator = context.createOscillator();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(from, at);
      oscillator.frequency.linearRampToValueAtTime(to, at + length);
      oscillator.connect(envelope(at, length, volume));
      schedule(oscillator, at, length);
    },
    noise: (frequency, length, volume) => {
      const at = context.currentTime;
      const samples = Math.ceil(context.sampleRate * length);
      const buffer = context.createBuffer(1, samples, context.sampleRate);
      const data = buffer.getChannelData(0);
      for (let index = 0; index < data.length; index += 1) data[index] = Math.random() * 2 - 1;
      const source = context.createBufferSource();
      source.buffer = buffer;
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(frequency, at);
      source.connect(filter);
      filter.connect(envelope(at, length, volume));
      schedule(source, at, length);
    },
    every: (ms, beat) => {
      let count = 0;
      beat(count);
      timers.push(window.setInterval(() => beat((count += 1)), ms));
    },
  });

  return {
    stop: () => {
      for (const timer of timers) window.clearInterval(timer);
      for (const source of sources) source.stop();
      sources.clear();
      output.disconnect();
    },
  };
}

function playFile(src: string, loop: boolean): Playing {
  const audio = new Audio(src);
  audio.loop = loop;
  // El navegador puede negarse (sin gesto) o el archivo no cargar: se juega en silencio, sin error.
  void audio.play()?.catch(() => undefined);
  return { stop: () => audio.pause() };
}

export function createWebAudioEngine(): SoundEngine {
  let context: AudioContext | null = null;
  let unlocked = false;

  return {
    unlock() {
      unlocked = true;
      try {
        if (!context && typeof AudioContext === 'function') context = new AudioContext();
        if (context?.state === 'suspended') void context.resume().catch(() => undefined);
      } catch {
        context = null;
      }
    },
    start(request: SoundRequest, src, loop) {
      if (!unlocked) return null;
      try {
        if (src) return playFile(src, loop);
        if (!context) return null;
        const recipe =
          request.kind === 'choice'
            ? CHOICE_SOUNDS[request.tone % CHOICE_SOUNDS.length]
            : SOUNDS[request.kind];
        return recipe ? synthesize(context, recipe) : null;
      } catch {
        return null;
      }
    },
    close() {
      unlocked = false;
      void context?.close().catch(() => undefined);
      context = null;
    },
  };
}
