import { plural } from '@libro/shared';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useGameAudio } from './GameAudio';
import { prefersReducedMotion } from './motion';

export interface TimerData {
  seconds: number;
  deadlineAt: string;
  serverNow: string;
}

/** El aro del reloj alrededor de la esfera. Decorativo: los segundos se dicen en texto. */
function Ring({ barProps }: { barProps?: React.SVGProps<SVGCircleElement> }) {
  return (
    <>
      <circle className="game-timer-rail" cx="50" cy="50" r="48" />
      {barProps ? <circle cx="50" cy="50" r="48" pathLength="100" {...barProps} /> : null}
    </>
  );
}

/** La decisión tiene límite de tiempo y su reloj aún no corre: arranca al abrir las opciones. */
export function PendingTimer({ seconds }: { seconds: number }) {
  return (
    <div className="game-timer" data-testid="game-timer-pending" aria-hidden="true">
      <svg viewBox="0 0 100 100" className="game-timer-track">
        <Ring />
      </svg>
      <p className="game-timer-seconds" data-waiting>
        {seconds} s
      </p>
    </div>
  );
}

/**
 * Cuenta regresiva de una decisión, con la hora del SERVIDOR. Al recibir el reloj en marcha, `deadlineAt - serverNow` es
 * lo que queda (no depende de que el reloj de este navegador esté en hora); el aviso de «se acabó» se programa con ese
 * tiempo y, si falla por poco, el servidor lo pide de nuevo. En una decisión por sonido el aro espera lleno mientras
 * suenan las opciones y empieza a vaciarse cuando quedan exactamente `seconds`.
 *
 * Accesible: el aro y el número son decorativos (`aria-hidden`); a los lectores de pantalla se les dice UNA vez, cuando
 * aparecen las opciones, cuántos segundos tienen (sin cuenta de cada segundo). Sin parpadeos: movimiento lineal; con
 * «reducir movimiento» el aro no se anima y avanza a saltos de un segundo.
 */
export function GameTimer({
  timer,
  receivedAt,
  active,
  onExpire,
}: {
  timer: TimerData;
  /** Hora de ESTE navegador (ms) en la que llegó la respuesta con `serverNow`. */
  receivedAt: number;
  /** Las opciones ya están a la vista y el reloj corre. */
  active: boolean;
  onExpire: () => void;
}) {
  const total = timer.seconds * 1000;
  const deadline = Date.parse(timer.deadlineAt);
  const skew = Date.parse(timer.serverNow) - receivedAt;
  // Lo que quedaba al recibir la respuesta (solo con datos del servidor).
  const leftAtReceipt = Math.max(0, deadline - Date.parse(timer.serverNow));
  const reduced = prefersReducedMotion();
  // Lo que ya pasó desde que llegó la respuesta hasta que se montó la cuenta (p. ej. tras el aviso de pantalla).
  const [mountedAt] = useState(() => Date.now());
  const elapsed = Math.max(0, mountedAt - receivedAt);
  const left = Math.max(0, leftAtReceipt - elapsed);
  const [seconds, setSeconds] = useState(() => Math.ceil(Math.min(total, left) / 1000));

  const audio = useGameAudio();
  // El reloj suena solo mientras corre.
  useEffect(() => {
    if (!active) return;
    audio.play({ kind: 'timer' });
    return () => audio.stop('timer');
  }, [active, audio]);

  const expire = useRef(onExpire);
  useEffect(() => {
    expire.current = onExpire;
  });

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      audio.stop('timer');
      expire.current();
    }, left);
    const interval = window.setInterval(() => {
      setSeconds(Math.max(0, Math.ceil(Math.min(total, deadline - (Date.now() + skew)) / 1000)));
    }, 250);
    return () => {
      window.clearTimeout(timeout);
      window.clearInterval(interval);
    };
  }, [left, total, deadline, skew, audio]);

  // Hasta que corre el reloj, el aro y los segundos no se ven; la región que lo anuncia está desde el principio
  // (un lector de pantalla puede no leer una región que aparece ya con texto).
  const waiting: CSSProperties | undefined = active ? undefined : { visibility: 'hidden' };
  const style = {
    '--timer-from': Math.min(1, (reduced ? seconds * 1000 : left) / total),
    '--timer-delay': `${Math.max(0, left - total)}ms`,
    '--timer-ms': `${Math.min(total, left)}ms`,
  } as CSSProperties;

  return (
    <div className="game-timer" data-testid="game-timer">
      <p role="status" className="sr-only">
        {active ? `Tienes ${plural(timer.seconds, 'segundo', 'segundos')} para decidir.` : ''}
      </p>
      <svg aria-hidden="true" viewBox="0 0 100 100" className="game-timer-track" style={waiting}>
        <Ring
          barProps={
            {
              className: 'game-timer-bar',
              style,
              ...(reduced ? {} : { 'data-running': true }),
            } as React.SVGProps<SVGCircleElement>
          }
        />
      </svg>
      <p aria-hidden="true" className="game-timer-seconds" style={waiting}>
        {seconds} s
      </p>
    </div>
  );
}
