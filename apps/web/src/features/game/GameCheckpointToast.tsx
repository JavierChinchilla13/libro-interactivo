import { useEffect, useState } from 'react';

/** Cuánto se queda el aviso a la vista antes de irse solo. */
export const CHECKPOINT_TOAST_MS = 3000;

/**
 * «Llegaste a un punto de control»: aviso discreto en la barra superior (entre «Salir» y los controles), así que no tapa
 * el texto, las decisiones ni el reloj, y no toca el reloj de la decisión. Se va solo a los 3 s o con un toque. Se monta
 * solo cuando el servidor acaba de guardar el punto. A los lectores de pantalla se les dice una vez, por una región en
 * vivo educada que existe antes de que aparezca el texto; lo visible es decorativo. Con «reducir movimiento» no se anima.
 */
export function CheckpointToast() {
  const [shown, setShown] = useState(true);
  const [announce, setAnnounce] = useState(false);

  useEffect(() => {
    // La región en vivo ya está en la página: el texto se añade después para que se anuncie.
    const announcing = window.setTimeout(() => setAnnounce(true), 50);
    const leaving = window.setTimeout(() => setShown(false), CHECKPOINT_TOAST_MS);
    return () => {
      window.clearTimeout(announcing);
      window.clearTimeout(leaving);
    };
  }, []);

  return (
    <>
      <p className="sr-only" role="status" aria-live="polite">
        {announce ? 'Llegaste a un punto de control' : ''}
      </p>
      {shown ? (
        <div
          aria-hidden="true"
          className="game-checkpoint"
          data-testid="game-checkpoint"
          onPointerDown={() => setShown(false)}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="game-icon">
            <path d="M6 21V4M6 4h11l-2 4 2 4H6" />
          </svg>
          <span>Llegaste a un punto de control</span>
        </div>
      ) : null}
    </>
  );
}
