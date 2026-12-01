import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { publicApi, publicKeys } from '../home/api';
import { Button } from '../../shared/ui/controls';

/** Nombre de la autora si el sitio todavía no lo trae (se cambia desde «Portada y autora» en el panel). */
export const AUTHOR_NAME_FALLBACK = '[PLACEHOLDER] Nombre de la autora';

/** Teléfono en vertical: el juego está pensado para horizontal. */
const PORTRAIT_PHONE = '(orientation: portrait) and (max-width: 640px)';
/** Pantalla chica (teléfono o tableta chica): se ve mejor en computadora. */
const SMALL_SCREEN = '(max-width: 1023px)';
const DISMISSED_KEY = 'libro_game_notice_ok';

export type ScreenNotice = 'rotate' | 'small' | null;

function matches(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(query).matches
    : false;
}

function wasDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Qué aviso corresponde ahora: «gira el teléfono» (vertical en teléfono), «se ve mejor en computadora» (pantalla chica) o
 * ninguno. Nunca bloquea: «Continuar de todos modos» lo cierra (y se recuerda en esta pestaña). Sigue los cambios de
 * orientación. No usa ningún bloqueo de orientación del navegador (no es fiable en iOS).
 */
export function useScreenNotice(): { notice: ScreenNotice; dismiss: () => void } {
  const [dismissed, setDismissed] = useState(wasDismissed);
  const [state, setState] = useState<ScreenNotice>(() =>
    matches(PORTRAIT_PHONE) ? 'rotate' : matches(SMALL_SCREEN) ? 'small' : null,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const lists = [PORTRAIT_PHONE, SMALL_SCREEN].map((query) => window.matchMedia(query));
    const update = () =>
      setState(matches(PORTRAIT_PHONE) ? 'rotate' : matches(SMALL_SCREEN) ? 'small' : null);
    for (const list of lists) list.addEventListener('change', update);
    return () => {
      for (const list of lists) list.removeEventListener('change', update);
    };
  }, []);
  return {
    notice: dismissed ? null : state,
    dismiss: () => {
      setDismissed(true);
      try {
        window.sessionStorage.setItem(DISMISSED_KEY, '1');
      } catch {
        /* sin almacenamiento: el aviso solo se cierra en esta pantalla */
      }
    },
  };
}

/** Aviso de pantalla: ocupa el lugar del juego hasta que la persona decide continuar. */
export function ScreenNoticeCard({
  notice,
  onContinue,
}: {
  notice: Exclude<ScreenNotice, null>;
  onContinue: () => void;
}) {
  const site = useQuery({ queryKey: publicKeys.site, queryFn: publicApi.site, staleTime: 60_000 });
  const author = site.data?.author?.name || AUTHOR_NAME_FALLBACK;
  return (
    <section
      role="region"
      aria-label="Aviso sobre tu pantalla"
      className="game-notice mx-auto flex w-full max-w-xl flex-col items-start gap-4 rounded-token-sm border border-line bg-surface p-5"
      data-notice={notice}
    >
      {notice === 'rotate' ? (
        <>
          <span aria-hidden="true" className="game-rotate-icon" />
          <h2 className="text-title-xl font-display">Gira tu teléfono</h2>
          <p>El juego está pensado para verse en horizontal. Gira el teléfono para jugar mejor.</p>
        </>
      ) : (
        <>
          <h2 className="text-title-xl font-display">Mejor en computadora</h2>
          <p>
            El juego se ve mejor en computadora. {author} prefiere que se juegue así, pero si
            quieres, puedes continuar.
          </p>
        </>
      )}
      <Button variant="secondary" onClick={onContinue}>
        Continuar de todos modos
      </Button>
    </section>
  );
}
