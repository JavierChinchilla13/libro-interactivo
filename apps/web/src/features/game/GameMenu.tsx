import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { Button } from '../../shared/ui/controls';
import { useGameVolume } from './GameAudio';

/** Lo que la partida en pantalla deja hacer desde el menú. Sin `onRestart` (no hay partida en curso) no se ofrece. */
export interface GameMenuActions {
  onRestart?: (() => void) | undefined;
  busy: boolean;
  /** Hay un reloj corriendo en el servidor: abrir el menú no lo detiene, y se avisa. */
  timing: boolean;
}

export const GameMenuContext = createContext<GameMenuActions>({ busy: false, timing: false });

function Switch({ label, on, onToggle }: { label: string; on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className="game-switch"
      onClick={onToggle}
    >
      <span>{label}</span>
      <span aria-hidden="true" className="game-switch-state">
        {on ? 'Sí' : 'No'}
      </span>
    </button>
  );
}

function MenuDialog({ onClose }: { onClose: () => void }) {
  const { onRestart, busy, timing } = useContext(GameMenuContext);
  const { sounds, music } = useGameVolume();
  const [confirming, setConfirming] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const textId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    // Modal nativo: el navegador atrapa el foco. Sin soporte (entorno de pruebas) se abre igual.
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }, []);

  return (
    <dialog
      ref={ref}
      className="game-menu"
      aria-labelledby={titleId}
      aria-describedby={confirming ? textId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
      onClick={(event) => {
        // Un toque en el fondo oscuro cierra.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="game-menu-card">
        {confirming && onRestart ? (
          <>
            <h2 id={titleId}>¿Reiniciar el juego?</h2>
            <p id={textId}>
              Se pierde la partida en curso y empiezas desde el principio. Los finales que ya
              descubriste se conservan.
            </p>
            <div className="game-menu-actions">
              <Button variant="secondary" autoFocus onClick={() => setConfirming(false)}>
                Cancelar
              </Button>
              <Button
                disabled={busy}
                onClick={() => {
                  onClose();
                  onRestart();
                }}
              >
                Sí, reiniciar
              </Button>
            </div>
          </>
        ) : (
          <>
            <h2 id={titleId}>Menú del juego</h2>
            {timing ? (
              <p className="game-hint">El reloj de esta decisión sigue corriendo.</p>
            ) : null}
            <Switch label="Sonidos" on={!sounds.muted} onToggle={sounds.toggle} />
            {music.available ? (
              <Switch label="Música" on={!music.muted} onToggle={music.toggle} />
            ) : null}
            <div className="game-menu-actions">
              {onRestart ? (
                <Button variant="secondary" disabled={busy} onClick={() => setConfirming(true)}>
                  Reiniciar el juego
                </Button>
              ) : null}
              <Button autoFocus onClick={onClose}>
                Seguir jugando
              </Button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}

/** Botón del menú, junto al de silencio. */
export function GameMenu() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="game-round"
        aria-label="Menú del juego"
        aria-haspopup="dialog"
        title="Menú del juego"
        onClick={() => setOpen(true)}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="game-icon">
          <path d="M5 7h14M5 12h14M5 17h14" />
        </svg>
      </button>
      {open ? (
        <MenuDialog
          onClose={() => {
            setOpen(false);
            button.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}
