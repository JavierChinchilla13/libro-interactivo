import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router';
import { Alert } from '../../shared/ui/layout';
import { MAIN_ID } from '../../shared/ui/nav';
import { GameMute } from './GameAudio';
import { GameFullscreen } from './GameFullscreen';
import { GameMenu } from './GameMenu';

export type GameView = 'setup' | 'scene' | 'report' | 'notice';
/** Ambiente de la pantalla: el normal, el lúgubre (muertes y encierro) o el iluminado (escapes). */
export type GameMoodName = 'normal' | 'gloomy' | 'bright';

/** Salir del juego: la partida queda guardada y se reanuda al volver. */
export function ExitLink() {
  return (
    <Link to="/panel" className="btn btn-secondary game-exit">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="game-icon">
        <path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9" />
      </svg>
      Salir
    </Link>
  );
}

/**
 * La pantalla del juego: ocupa todo lo visible, con su ambiente de fondo y, arriba a la derecha, el silencio y la
 * pantalla completa. Cada vista coloca sus piezas en las áreas de la rejilla (barra, texto, pie y escena).
 */
export function GameShell({
  view,
  mood = 'normal',
  tint,
  heading,
  error,
  children,
}: {
  view: GameView;
  mood?: GameMoodName;
  /** Color de fondo de la escena: tiñe el ambiente mientras la historia no traiga imagen. */
  tint?: string | undefined;
  /** Título de la partida para lectores de pantalla. */
  heading?: string;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <main
      id={MAIN_ID}
      tabIndex={-1}
      className="game-screen"
      data-view={view}
      data-mood={mood}
      style={tint ? ({ '--game-tint': tint } as CSSProperties) : undefined}
    >
      <div aria-hidden="true" className="game-amb" />
      {mood === 'normal' ? null : (
        // El ambiente del final se funde encima del normal, sin saltos.
        <div key={mood} aria-hidden="true" className="game-amb game-amb-mood" />
      )}
      {heading ? <h1 className="sr-only">{heading}</h1> : null}
      {children}
      <div className="game-tools">
        <GameMute />
        <GameMenu />
        <GameFullscreen />
      </div>
      {error ? (
        <div className="game-error">
          <Alert tone="danger">{error}</Alert>
        </div>
      ) : null}
    </main>
  );
}
