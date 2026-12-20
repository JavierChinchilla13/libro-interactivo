/**
 * La música de fondo del juego: un canal propio, aparte de los sonidos (que cortan unos a otros). Solo existe si la
 * historia trae un archivo, y no se descarga hasta que puede sonar: con gesto, a la vista y sin silenciar.
 */
export type MusicElement = Pick<
  HTMLAudioElement,
  'play' | 'pause' | 'paused' | 'loop' | 'volume' | 'preload' | 'removeAttribute'
>;

/** Acompaña sin tapar el texto ni los sonidos. */
export const MUSIC_VOLUME = 0.25;

export function createMusicPlayer(create: (src: string) => MusicElement, initiallyMuted: boolean) {
  let source: string | undefined;
  let element: MusicElement | undefined;
  let muted = initiallyMuted;
  let hidden = false;
  let unlocked = false;

  const sync = () => {
    if (!source || muted || hidden || !unlocked) {
      element?.pause();
      return;
    }
    if (!element) {
      element = create(source);
      element.preload = 'none';
      element.loop = true;
      element.volume = MUSIC_VOLUME;
    }
    // El navegador puede negarse todavía: se vuelve a intentar con el siguiente gesto.
    if (element.paused) void element.play()?.catch(() => undefined);
  };
  const release = () => {
    element?.pause();
    element?.removeAttribute('src');
    element = undefined;
  };

  return {
    setSource(next: string | undefined) {
      if (next === source) return;
      release();
      source = next;
      sync();
    },
    setMuted(next: boolean) {
      muted = next;
      sync();
    },
    setHidden(next: boolean) {
      hidden = next;
      sync();
    },
    unlock() {
      unlocked = true;
      sync();
    },
    dispose() {
      release();
      source = undefined;
    },
  };
}
