import type { GameSessionResponse } from '@libro/shared';

/** Sonidos del juego: mientras se escribe, mientras corre el reloj, al morir o quedar encerrado y al escapar. */
export type SoundKind = 'typing' | 'timer' | 'error' | 'escape' | 'choice';

export type SoundRequest =
  | { kind: Exclude<SoundKind, 'choice'> }
  /** El sonido de una opción en la decisión por sonido; `tone` elige el provisional si no hay archivo. */
  | { kind: 'choice'; tone: number; src?: string | undefined };

export type SoundSources = NonNullable<GameSessionResponse['sounds']>;

export interface Playing {
  stop: () => void;
}

/** Quien produce el audio (Web Audio en el navegador; un motor falso en las pruebas). */
export interface SoundEngine {
  /** Se llama dentro de un gesto de la persona: a partir de ahí se puede sonar. */
  unlock: () => void;
  /** Empieza un sonido (el archivo `src` o el sintetizado). `null` si todavía no se puede sonar. */
  start: (request: SoundRequest, src: string | undefined, loop: boolean) => Playing | null;
  close: () => void;
}

/** Los que duran mientras pasa algo: se retoman al quitar el silencio, al volver a la pestaña o tras el primer gesto. */
const LOOPING: ReadonlySet<SoundKind> = new Set<SoundKind>(['typing', 'timer']);

/**
 * El ÚNICO gestor de sonido: hay un solo canal, así que dos sonidos nunca se solapan (lo nuevo corta lo anterior).
 * Recuerda qué debería estar sonando aunque no pueda sonar (silencio, pestaña oculta o sin gesto todavía).
 */
export function createSoundManager(engine: SoundEngine, initiallyMuted: boolean) {
  let wanted: SoundRequest | null = null;
  let playing: Playing | null = null;
  let muted = initiallyMuted;
  let hidden = false;
  let sources: SoundSources = {};

  const silence = () => {
    playing?.stop();
    playing = null;
  };
  const start = () => {
    if (!wanted || muted || hidden) return;
    const src = wanted.kind === 'choice' ? wanted.src : sources[wanted.kind];
    playing = engine.start(wanted, src, LOOPING.has(wanted.kind));
  };
  /** Retoma lo continuo que tocaba; un sonido de una sola vez no se repite tarde. */
  const resume = () => {
    if (!playing && wanted && LOOPING.has(wanted.kind)) start();
  };

  return {
    play(request: SoundRequest) {
      silence();
      wanted = request;
      start();
    },
    /** Corta lo que suena; con un tipo, solo si es el que toca ahora. */
    stop(kind?: SoundKind) {
      if (kind && wanted?.kind !== kind) return;
      silence();
      wanted = null;
    },
    setSources(next: SoundSources | undefined) {
      sources = next ?? {};
    },
    setMuted(next: boolean) {
      muted = next;
      if (muted) silence();
      else resume();
    },
    setHidden(next: boolean) {
      hidden = next;
      if (hidden) silence();
      else resume();
    },
    unlock() {
      engine.unlock();
      resume();
    },
    dispose() {
      silence();
      wanted = null;
      engine.close();
    },
  };
}

export type SoundManager = ReturnType<typeof createSoundManager>;
