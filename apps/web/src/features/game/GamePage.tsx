import type { GameSessionResponse, GameStartRequest } from '@libro/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiClientError } from '../../shared/api/client';
import { errorMessage } from '../../shared/api/messages';
import { Alert, Loading } from '../../shared/ui/layout';
import { readerKeys } from '../reader/api';
import { gameApi } from './api';
import { GameAudioProvider, useGameAudio } from './GameAudio';
import { GameEnding } from './GameEnding';
import { GameMenuContext } from './GameMenu';
import { ScreenNoticeCard, useScreenNotice } from './GameNotices';
import { GamePlay } from './GamePlay';
import { GameSetup } from './GameSetup';
import { ExitLink, GameShell } from './GameShell';
import './game.css';

/** Cuántas veces se reintenta «se acabó el tiempo» si el servidor aún no lo da por vencido (su reloj manda). */
const TIMEOUT_RETRIES = 6;
const TIMEOUT_RETRY_MS = 500;
/** El servidor dice que lo que se pidió ya no encaja con la partida. */
const isConflict = (error: unknown) => error instanceof ApiClientError && error.status === 409;

/**
 * El juego de un libro. Al abrir busca la partida en curso (se reanuda sola, con lo vencido ya resuelto por el servidor)
 * y, si no hay, muestra la bienvenida y pide elegir modo, color y modo sin prisa. Cada decisión y cada «se acabó el tiempo» las valida y
 * resuelve el servidor; el cliente solo muestra y manda ids.
 */
function Game() {
  const { bookId = '' } = useParams();
  const client = useQueryClient();
  const audio = useGameAudio();
  const { notice, dismiss } = useScreenNotice();
  const [session, setSession] = useState<GameSessionResponse | null>(null);
  const [step, setStep] = useState(0);
  // El servidor acaba de guardar un punto de control en esta escena. Se decide al llegar la respuesta de la acción, no se
  // pierde cuando «ya leí» devuelve la misma escena sin el dato, y cada respuesta nueva lo reemplaza.
  const [reached, setReached] = useState(false);
  // Hora de ESTE navegador en la que llegó la última respuesta: sirve para corregir el desfase con la hora del servidor.
  const [receivedAt, setReceivedAt] = useState(0);
  // Cuántas respuestas se han mostrado: un aviso de tiempo pedido para una anterior ya no vale.
  const shown = useRef(0);

  const accept = useCallback(
    (data: GameSessionResponse) => {
      shown.current += 1;
      setReceivedAt(Date.now());
      audio.setSources(data.sounds);
      setSession(data);
      setReached(data.checkpointReached === true);
      setStep((n) => n + 1);
      if (data.status === 'completed') {
        void client.invalidateQueries({ queryKey: readerKeys.progress(bookId) });
      }
    },
    [audio, bookId, client],
  );

  const load = useMutation({
    mutationFn: () => gameApi.current(bookId),
    onSuccess: (data) => {
      if (data.session) accept(data.session);
    },
  });
  const begin = load.mutate;
  /** Vuelve a preguntar qué hay: la partida en curso o, si ya no hay, la bienvenida. */
  const reload = useCallback(() => {
    setSession(null);
    begin();
  }, [begin]);

  /**
   * Esta pantalla quedó atrás (otra pestaña, otro aparato, un ciclo de la historia): se pide la partida como está y se
   * muestra, para no dejar a la persona pulsando algo que el servidor ya no acepta.
   */
  const resync = useCallback(
    async (sessionId: string) => {
      try {
        const data = await gameApi.get(sessionId);
        // Reiniciada desde otro sitio: no hay nada que mostrar de esta.
        if (data.status === 'abandoned') reload();
        else accept(data);
      } catch {
        // Queda el aviso de lo que falló; al recargar se vuelve a intentar.
      }
    },
    [accept, reload],
  );
  const start = useMutation({
    mutationFn: (profile?: GameStartRequest) => gameApi.start(bookId, profile),
    onSuccess: accept,
  });
  /** Ya se leyó la escena: el servidor arranca su reloj. La escena es la misma: la pantalla no vuelve a empezar. */
  const ready = useMutation({
    mutationFn: () => {
      if (!session) throw new Error('Sin partida');
      return gameApi.ready(session.sessionId, session.scene.id);
    },
    onSuccess: (data) => {
      if (data.status !== 'in_progress' || data.scene.id !== session?.scene.id || data.resolution) {
        accept(data);
        return;
      }
      shown.current += 1;
      setReceivedAt(Date.now());
      setSession(data);
    },
    onError: (error) => {
      if (session && isConflict(error)) void resync(session.sessionId);
    },
  });
  const choose = useMutation({
    mutationFn: (choiceId: string) => {
      if (!session) throw new Error('Sin partida');
      // No se corta el sonido aquí: la escena siguiente pide los suyos y, si el envío falla, el reloj sigue sonando.
      return gameApi.choose(session.sessionId, choiceId, session.scene.id);
    },
    onSuccess: accept,
    onError: (error) => {
      if (session && isConflict(error)) void resync(session.sessionId);
    },
  });
  const timeout = useMutation({
    /** `null`: mientras se pedía, la partida avanzó (se decidió a tiempo) y el aviso se abandona. */
    mutationFn: async () => {
      if (!session) throw new Error('Sin partida');
      const asked = shown.current;
      for (let attempt = 0; ; attempt += 1) {
        try {
          const data = await gameApi.timeout(session.sessionId);
          return shown.current === asked ? data : null;
        } catch (error) {
          if (shown.current !== asked) return null;
          if (!isConflict(error)) throw error;
          if (attempt >= TIMEOUT_RETRIES) {
            // Ya no es cuestión de esperar: esta pantalla quedó atrás.
            const current = await gameApi.get(session.sessionId);
            return shown.current === asked ? current : null;
          }
          await new Promise((resolve) => window.setTimeout(resolve, TIMEOUT_RETRY_MS));
          if (shown.current !== asked) return null;
        }
      }
    },
    onSuccess: (data) => {
      if (!data) return;
      // Se cerró mientras vencía (se reinició desde otro sitio): se pregunta qué hay ahora.
      if (data.status === 'abandoned') reload();
      else accept(data);
    },
  });

  /** Desde el principio, con el mismo perfil. Si la partida sigue en curso, primero se cierra. */
  const restart = useMutation({
    mutationFn: async () => {
      if (!session) throw new Error('Sin partida');
      if (session.status === 'in_progress') await gameApi.abandon(session.sessionId);
      return gameApi.start(bookId, {
        gender: session.profile.gender,
        orbColor: session.profile.orbColor,
        noTimeLimit: session.profile.noTimeLimit,
      });
    },
    onSuccess: accept,
    // En curso, pudo cerrarse la anterior sin abrirse la nueva: se pregunta al servidor cómo quedó. Desde un final, la
    // pantalla se queda con su aviso.
    onError: () => {
      if (session?.status === 'in_progress') reload();
    },
  });
  const restore = useMutation({
    mutationFn: () => {
      if (!session) throw new Error('Sin partida');
      return gameApi.restoreCheckpoint(session.sessionId);
    },
    onSuccess: accept,
  });

  useEffect(() => {
    begin();
  }, [begin, bookId]);

  useEffect(() => {
    const previous = document.title;
    document.title = `${session?.title ?? 'Juego'} · Universo Memorias`;
    return () => {
      document.title = previous;
    };
  }, [session?.title]);

  // Cada intento nuevo borra el aviso que dejó el otro: no se arrastra a las escenas siguientes. Y cuando la decisión
  // avanza, el aviso de tiempo que siguiera en curso deja de contar (no traba las decisiones de la escena nueva).
  const onChoose = useCallback(
    (choiceId: string) => {
      if (timeout.isError) timeout.reset();
      if (ready.isError) ready.reset();
      choose.mutate(choiceId, { onSuccess: () => timeout.reset() });
    },
    [choose, ready, timeout],
  );
  const onReady = useCallback(() => {
    if (choose.isError) choose.reset();
    ready.mutate();
  }, [choose, ready]);
  const onExpire = useCallback(() => {
    // Reiniciando, el reloj de la partida que se cierra ya no cuenta.
    if (restart.isPending) return;
    if (choose.isError) choose.reset();
    timeout.mutate();
  }, [choose, restart.isPending, timeout]);

  const failure = load.isError ? load.error : null;
  if (failure && !session) {
    const blocked =
      failure instanceof ApiClientError &&
      (failure.code === 'NOT_UNLOCKED' || failure.code === 'NOT_FOUND');
    return (
      <GameShell view="notice">
        <div className="game-card">
          <Alert tone={blocked ? 'neutral' : 'danger'}>
            {blocked
              ? 'El juego todavía no está disponible. Completa los quizzes anteriores y vuelve.'
              : errorMessage(failure)}
          </Alert>
          <Link to="/panel" className="btn btn-secondary">
            Volver al panel
          </Link>
        </div>
      </GameShell>
    );
  }

  if (notice) {
    return (
      <GameShell view="notice">
        <div className="game-bar">
          <ExitLink />
        </div>
        <div className="game-card">
          <ScreenNoticeCard notice={notice} onContinue={dismiss} />
        </div>
      </GameShell>
    );
  }

  if (!session) {
    return load.isSuccess ? (
      <GameSetup
        intro={load.data.intro}
        pending={start.isPending}
        error={
          start.isError
            ? errorMessage(start.error)
            : restart.isError
              ? errorMessage(restart.error)
              : undefined
        }
        onStart={(profile) => start.mutate(profile)}
      />
    ) : (
      <GameShell view="notice">
        <div className="game-bar">
          <ExitLink />
        </div>
        <div className="game-card">
          <Loading label="Preparando el juego…" />
        </div>
      </GameShell>
    );
  }

  const ended = session.status !== 'in_progress';
  const busy =
    choose.isPending ||
    ready.isPending ||
    timeout.isPending ||
    restart.isPending ||
    restore.isPending;
  const failed = [choose, ready, timeout, start, restart, restore].find(
    (mutation) => mutation.isError,
  );
  const error = failed?.error ? errorMessage(failed.error) : undefined;
  return (
    <GameMenuContext.Provider
      value={{
        // Al terminar, reiniciar ya está en la pantalla del final.
        onRestart: ended ? undefined : () => restart.mutate(),
        busy,
        timing: session.timer !== undefined && !ended,
      }}
    >
      {ended ? (
        <GameEnding
          key={session.sessionId}
          session={session}
          error={error}
          busy={restart.isPending || restore.isPending}
          onReplay={() => restart.mutate()}
          onRestore={session.checkpointAvailable ? () => restore.mutate() : undefined}
        />
      ) : (
        <GamePlay
          key={step}
          session={session}
          receivedAt={receivedAt}
          busy={busy}
          error={error}
          onChoose={onChoose}
          onReady={onReady}
          onExpire={onExpire}
          checkpointReached={reached}
        />
      )}
    </GameMenuContext.Provider>
  );
}

export function GamePage() {
  return (
    <GameAudioProvider>
      <Game />
    </GameAudioProvider>
  );
}
