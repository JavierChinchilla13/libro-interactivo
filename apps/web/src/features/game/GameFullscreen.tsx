import { useEffect, useState } from 'react';

/**
 * Pantalla completa del navegador (opcional). `document.fullscreenEnabled` dice si se puede: en iPhone no existe (solo
 * en iPad), así que allí el botón no sale.
 * https://developer.mozilla.org/en-US/docs/Web/API/Document/fullscreenEnabled
 */
export function GameFullscreen() {
  const [supported] = useState(
    () =>
      document.fullscreenEnabled === true &&
      typeof document.documentElement.requestFullscreen === 'function',
  );
  const [active, setActive] = useState(() => Boolean(document.fullscreenElement));

  useEffect(() => {
    const update = () => setActive(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);

  if (!supported) return null;
  const toggle = () => {
    // El navegador puede negarse (p. ej. dentro de un marco): el juego sigue igual.
    const request = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen();
    void request.catch(() => undefined);
  };
  const label = active ? 'Salir de pantalla completa' : 'Pantalla completa';
  return (
    <button type="button" className="game-round" aria-label={label} title={label} onClick={toggle}>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="game-icon">
        {active ? (
          <path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" />
        ) : (
          <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
        )}
      </svg>
    </button>
  );
}
