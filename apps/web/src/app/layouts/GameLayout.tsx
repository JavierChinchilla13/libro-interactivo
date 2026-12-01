import { lazy, Suspense, useEffect } from 'react';
import { Outlet } from 'react-router';
import { useSession } from '../../features/auth/session';
import '../../features/game/game.css';

/** La franja de «Modo prueba» solo la necesita el equipo: se carga aparte. */
const TestModeBanner = lazy(() =>
  import('../../features/reader/TestModeBanner').then((module) => ({
    default: module.TestModeBanner,
  })),
);

/**
 * Marco del juego: a pantalla completa, sin la cabecera ni el pie del sitio. El equipo ve la franja de «Modo prueba» en
 * su versión compacta. Al salir del juego se abandona también la pantalla completa del navegador.
 */
export function GameLayout() {
  const session = useSession();
  // El rol es del servidor; aquí solo decide si se dibuja la franja.
  const staff = session.data?.role === 'EDITOR' || session.data?.role === 'ADMIN';

  // En un iPhone con muesca el fondo llega hasta los bordes; las piezas se apartan con `env(safe-area-inset-*)`. Solo
  // mientras se juega: el resto del sitio no cambia.
  useEffect(() => {
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    const before = viewport?.content;
    if (!viewport || before === undefined) return;
    viewport.content = `${before}, viewport-fit=cover`;
    return () => {
      viewport.content = before;
    };
  }, []);

  useEffect(
    () => () => {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    },
    [],
  );

  return (
    <div className="game-root">
      {staff ? (
        <Suspense fallback={null}>
          <TestModeBanner compact />
        </Suspense>
      ) : null}
      <Outlet />
    </div>
  );
}
