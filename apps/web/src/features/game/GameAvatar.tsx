import { useEffect, useRef, useState } from 'react';
import { isLowPowerDevice } from '../../shared/field/fieldEffects';
import { claimAnimation, releaseAnimation } from '../../shared/lib/animationSlot';
import { GameOrb, orbHue } from './GameOrb';
import { prefersReducedMotion } from './motion';
import type { OrbHandle } from './orb/engine';

/** Teléfono: dedo como puntero, o pantalla estrecha o muy baja. Ahí la esfera se dibuja con topes menores. */
function isPhone(): boolean {
  return (
    (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
    window.innerWidth < 800 ||
    window.innerHeight <= 500
  );
}

/**
 * La esfera del jugador: un lienzo animado (se descarga aparte) sobre una de respaldo hecha con CSS, que es la que se ve
 * mientras carga o si no hay lienzo. Es la única animación fuerte de la pantalla: se pausa con la pestaña oculta y fuera
 * de pantalla; con «reducir movimiento», ahorro de datos o un equipo modesto es una imagen quieta. Con `gone` (muertes y
 * encierro) se deshace. Es decorativa: el color se dice con texto donde importa.
 */
export function GameAvatar({ colorId, gone = false }: { colorId: string; gone?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const orbRef = useRef<OrbHandle | null>(null);
  const [live, setLive] = useState(false);
  const hue = orbHue(colorId);
  // Lo que toca dibujar cuando el lienzo termine de cargar.
  const wanted = useRef({ hue, gone });

  useEffect(() => {
    wanted.current = { hue, gone };
    orbRef.current?.setHue(hue);
    if (gone) orbRef.current?.dissolve();
  }, [hue, gone]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof IntersectionObserver === 'undefined') return;
    let cancelled = false;
    let visible = true;
    let orb: OrbHandle | null = null;
    // Solo un elemento animado corre a la vez en toda la página.
    const runner = { pause: () => orb?.pause() };
    const sync = () => {
      if (!orb) return;
      if (visible && !document.hidden) {
        claimAnimation(runner);
        orb.resume();
      } else {
        orb.pause();
        releaseAnimation(runner);
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry) return;
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(canvas);
    document.addEventListener('visibilitychange', sync);
    void import('./orb/engine')
      .then(({ mountOrb }) => {
        if (cancelled) return;
        orb = mountOrb(canvas, {
          hue: wanted.current.hue,
          still: prefersReducedMotion() || isLowPowerDevice(),
          phone: isPhone(),
        });
        if (!orb) return;
        orbRef.current = orb;
        if (wanted.current.gone) orb.dissolve();
        setLive(true);
        sync();
      })
      // Sin red o sin el archivo: queda la esfera de CSS.
      .catch(() => undefined);
    return () => {
      cancelled = true;
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
      orb?.destroy();
      orbRef.current = null;
      releaseAnimation(runner);
    };
  }, []);

  return (
    <span className="game-avatar" data-live={live || undefined}>
      <GameOrb colorId={colorId} className={`game-orb-avatar ${gone ? 'game-orb-gone' : ''}`} />
      <canvas ref={canvasRef} aria-hidden="true" className="game-avatar-canvas" />
    </span>
  );
}
