import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { createMusicPlayer } from './audio/musicPlayer';
import { createSoundManager, type SoundManager } from './audio/soundManager';
import { createWebAudioEngine } from './audio/webAudioEngine';

/**
 * Sonido del juego: un solo gestor para toda la pantalla (así nunca suenan dos a la vez) y el silencio, que se recuerda
 * en este navegador. El audio arranca solo después de un gesto de la persona (clic o tecla). Todo se puede jugar sin
 * sonido: lo que suena se dice también con texto. La música va por su propio canal y se silencia aparte.
 */
export type GameAudio = Pick<SoundManager, 'play' | 'stop' | 'setSources'>;

const noop = () => undefined;
const ControlsContext = createContext<GameAudio>({ play: noop, stop: noop, setSources: noop });
const MuteContext = createContext<{ muted: boolean; toggle: () => void }>({
  muted: false,
  toggle: noop,
});

const MusicContext = createContext<{ available: boolean; muted: boolean; toggle: () => void }>({
  available: false,
  muted: false,
  toggle: noop,
});

const MUTE_KEY = 'libro_game_muted';
const MUSIC_KEY = 'libro_game_music_muted';

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean) {
  try {
    window.localStorage.setItem(key, on ? '1' : '0');
  } catch {
    // Sin almacenamiento el silencio dura lo que dure la pantalla.
  }
}

/** Con «ahorro de datos» la música no se descarga. */
const savesData = () =>
  (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

export function GameAudioProvider({ children }: { children: ReactNode }) {
  const [muted, setMuted] = useState(() => readFlag(MUTE_KEY));
  const [musicMuted, setMusicMuted] = useState(() => readFlag(MUSIC_KEY));
  const [musicSource, setMusicSource] = useState<string | undefined>(undefined);
  // Estable durante toda la pantalla: quien lo usa no se vuelve a ejecutar al cambiar el silencio.
  const [manager] = useState(() => createSoundManager(createWebAudioEngine(), readFlag(MUTE_KEY)));
  const [music] = useState(() => createMusicPlayer((src) => new Audio(src), readFlag(MUSIC_KEY)));
  const [controls] = useState<GameAudio>(() => ({
    play: manager.play,
    stop: manager.stop,
    setSources: (sources) => {
      manager.setSources(sources);
      setMusicSource(savesData() ? undefined : sources?.music);
    },
  }));

  useEffect(() => {
    const unlock = () => {
      manager.unlock();
      music.unlock();
    };
    const visibility = () => {
      manager.setHidden(document.hidden);
      music.setHidden(document.hidden);
    };
    // En fase de captura: el audio queda listo antes de que el botón pulsado pida un sonido.
    window.addEventListener('click', unlock, true);
    window.addEventListener('keydown', unlock, true);
    document.addEventListener('visibilitychange', visibility);
    // Si la persona ya había interactuado con el sitio, no hace falta esperar otro gesto.
    if (navigator.userActivation?.hasBeenActive) unlock();
    return () => {
      window.removeEventListener('click', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      document.removeEventListener('visibilitychange', visibility);
      manager.dispose();
      music.dispose();
    };
  }, [manager, music]);

  useEffect(() => {
    manager.setMuted(muted);
  }, [manager, muted]);
  useEffect(() => {
    music.setMuted(musicMuted);
  }, [music, musicMuted]);
  useEffect(() => {
    music.setSource(musicSource);
  }, [music, musicSource]);

  const toggle = useCallback(() => {
    setMuted((current) => {
      writeFlag(MUTE_KEY, !current);
      return !current;
    });
  }, []);
  const toggleMusic = useCallback(() => {
    setMusicMuted((current) => {
      writeFlag(MUSIC_KEY, !current);
      return !current;
    });
  }, []);

  return (
    <ControlsContext.Provider value={controls}>
      <MuteContext.Provider value={{ muted, toggle }}>
        <MusicContext.Provider
          value={{ available: musicSource !== undefined, muted: musicMuted, toggle: toggleMusic }}
        >
          {children}
        </MusicContext.Provider>
      </MuteContext.Provider>
    </ControlsContext.Provider>
  );
}

/** Silencio de los sonidos y de la música, para el menú del juego. */
export function useGameVolume() {
  return { sounds: useContext(MuteContext), music: useContext(MusicContext) };
}

export function useGameAudio(): GameAudio {
  return useContext(ControlsContext);
}

/** Botón de silencio, arriba a la derecha de la pantalla del juego. */
export function GameMute() {
  const { muted, toggle } = useContext(MuteContext);
  return (
    <button
      type="button"
      className="game-round game-mute"
      aria-label="Silenciar sonidos"
      aria-pressed={muted}
      title={muted ? 'Activar sonidos' : 'Silenciar sonidos'}
      onClick={toggle}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="game-icon">
        <path d="M4 9v6h4l5 4V5L8 9H4Z" />
        {muted ? (
          <path d="m17 9 5 6m0-6-5 6" />
        ) : (
          <path d="M16.5 8.5a5 5 0 0 1 0 7M19.5 6a9 9 0 0 1 0 12" />
        )}
      </svg>
    </button>
  );
}
