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
      setStep((n) => n + 1);
      if (data.status === 'completed') {
        void client.invalidateQueries({ queryKey: readerKeys.progress(bookId) });
      }
    },
    [audio, bookId, client],
  );

  /**
   * Esta pantalla quedó atrás (otra pestaña, otro aparato, un ciclo de la historia): se pide la partida como está y se
   * muestra, para no dejar a la persona pulsando algo que el servidor ya no acepta.
   */
  const resync = useCallback(
    async (sessionId: string) => {
      try {
        accept(await gameApi.get(sessionId));
      } catch {
        // Queda el aviso de lo que falló; al recargar se vuelve a intentar.
      }
    },
    [accept],
  );

  const load = useMutation({
    mutationFn: () => gameApi.current(bookId),
    onSuccess: (data) => {
      if (data.session) accept(data.session);
    },
  });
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
      if (data) accept(data);
    },
  });

  const begin = load.mutate;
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
    if (choose.isError) choose.reset();
    timeout.mutate();
  }, [choose, timeout]);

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
        error={start.isError ? errorMessage(start.error) : undefined}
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
  const busy = choose.isPending || ready.isPending || timeout.isPending;
  const failed = [choose, ready, timeout, start].find((mutation) => mutation.isError);
  const error = failed?.error ? errorMessage(failed.error) : undefined;
  return ended ? (
    <GameEnding
      key={session.sessionId}
      session={session}
      error={error}
      replaying={start.isPending}
      onReplay={() => {
        // Jugar de nuevo conserva género, color y modo sin prisa.
        start.mutate({
          gender: session.profile.gender,
          orbColor: session.profile.orbColor,
          noTimeLimit: session.profile.noTimeLimit,
        });
      }}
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
    />
  );
}

export function GamePage() {
  return (
    <GameAudioProvider>
      <Game />
    </GameAudioProvider>
  );
}
