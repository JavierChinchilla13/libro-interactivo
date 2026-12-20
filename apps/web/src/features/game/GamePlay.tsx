import { soundSequenceMs } from '@libro/game-core';
import { plural, type GameSessionResponse, type PublicGameScene } from '@libro/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '../../shared/ui/controls';
import { GameAvatar } from './GameAvatar';
import { CheckpointToast } from './GameCheckpointToast';
import { ExitLink, GameShell } from './GameShell';
import { GameStage } from './GameStage';
import { GameTimer, PendingTimer } from './GameTimer';
import { PagedText } from './PagedText';
import { TimeoutNotice } from './TimeoutNotice';
import { useSoundSequence } from './useSoundSequence';

const SILENT: PublicGameScene['choices'] = [];
/**
 * Lo que tardan las decisiones en responder tras pulsar «Ver las opciones»: salen bajo el dedo y el segundo clic de un
 * doble clic (o doble toque) elegiría una sin querer.
 */
const OPEN_GUARD_MS = 600;

/** Recuadro de advertencia, con el ambiente lúgubre: el texto de la escena no se ve hasta aceptarlo. */
function SceneWarning({
  heading,
  notice,
  error,
  onAccept,
}: {
  heading: string;
  notice: NonNullable<PublicGameScene['notice']>;
  error?: string | undefined;
  onAccept: () => void;
}) {
  const textId = useId();
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus({ preventScroll: true }), []);
  return (
    <GameShell view="notice" mood="gloomy" heading={heading} error={error}>
      <div className="game-bar">
        <ExitLink />
      </div>
      <section className="game-card game-warning" aria-label="Advertencia">
        <h2>Advertencia</h2>
        <div id={textId}>
          {notice.text
            .split('\n')
            .filter((paragraph) => paragraph.trim() !== '')
            .map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
        </div>
        <Button ref={button} size="lg" aria-describedby={textId} onClick={onAccept}>
          {notice.buttonLabel}
        </Button>
      </section>
    </GameShell>
  );
}

/**
 * Una escena en juego: el texto por páginas a un lado, con las decisiones debajo, y la esfera del jugador con el reloj al
 * otro (en vertical, uno encima de otro).
 *
 * El reloj nunca corre mientras quede texto sin leer: en una decisión con límite las opciones no salen hasta que la
 * persona llega al final y pulsa «Ver las opciones»; en ese momento se avisa al servidor, que arranca su reloj. Se puede
 * volver atrás en cualquier momento. En una decisión por sonido, antes suenan uno tras otro (con su número y subtítulo,
 * para jugar también en silencio). Una decisión bloqueada se ve en gris con su aviso, no se puede activar y sigue siendo
 * legible y enfocable con teclado y lector de pantalla.
 */
export function GamePlay({
  session,
  receivedAt,
  busy,
  error,
  onChoose,
  onReady,
  onExpire,
  checkpointReached = false,
}: {
  session: GameSessionResponse;
  receivedAt: number;
  busy: boolean;
  error?: string | undefined;
  onChoose: (choiceId: string) => void;
  onReady: () => void;
  onExpire: () => void;
  /** El servidor acaba de guardar un punto de control al entrar a esta escena (solo se avisa una vez). */
  checkpointReached?: boolean;
}) {
  const hintBase = useId();
  const { scene, timer, pendingTimer, resolution, profile } = session;
  const bySound = scene.choices.some((choice) => choice.sound);
  // Si la escena llega con el reloj ya en marcha (al recargar), ya se leyó: no se reescribe mientras el tiempo corre.
  const [startedRunning] = useState(() => timer !== undefined);
  const [atEnd, setAtEnd] = useState(false);
  // Sin reloj, una decisión por sonido espera igualmente a que se haya leído: cuándo se pidió escuchar.
  const [listenedAt, setListenedAt] = useState<number | null>(null);
  const gated = !timer && (pendingTimer !== undefined || (bySound && listenedAt === null));
  // Con reloj, lo que falta para las opciones lo dice el servidor: lo que quedaba menos los segundos de la decisión.
  const wait = timer
    ? Math.max(0, Date.parse(timer.deadlineAt) - Date.parse(timer.serverNow) - timer.seconds * 1000)
    : bySound
      ? soundSequenceMs(scene.choices)
      : 0;
  const since = timer ? receivedAt : (listenedAt ?? receivedAt);
  const [waited, setWaited] = useState<number | null>(null);
  const ready = !gated && (wait === 0 || waited === since);
  useEffect(() => {
    if (gated || wait === 0) return;
    // La espera corre desde que LLEGÓ la respuesta: si la escena se pinta más tarde, ya pasó parte o toda.
    const rest = Math.max(0, wait - (Date.now() - since));
    const timeout = window.setTimeout(() => setWaited(since), rest);
    return () => window.clearTimeout(timeout);
  }, [gated, wait, since]);
  const heard = useSoundSequence(gated ? SILENT : scene.choices, wait, since);

  const [guarded, setGuarded] = useState(false);
  useEffect(() => {
    if (!guarded) return;
    const timeout = window.setTimeout(() => setGuarded(false), OPEN_GUARD_MS);
    return () => window.clearTimeout(timeout);
  }, [guarded]);

  // El aviso de la escena va antes que su texto, cada vez que se entra. Con el reloj ya en marcha (al recargar) no se
  // repite: se vio antes de abrir las opciones y taparía el tiempo que corre.
  const [acknowledged, setAcknowledged] = useState(false);

  const listRef = useRef<HTMLUListElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    // El botón que abrió las opciones ya no está: el foco pasa a la lista, sin elegir ninguna por la persona.
    if (!ready || !opened.current) return;
    opened.current = false;
    listRef.current?.focus({ preventScroll: true });
  }, [ready]);

  const open = () => {
    opened.current = true;
    setGuarded(true);
    if (pendingTimer) onReady();
    else setListenedAt(Date.now());
  };

  if (scene.notice && !acknowledged && !startedRunning) {
    return (
      <SceneWarning
        heading={session.title}
        notice={scene.notice}
        error={error}
        onAccept={() => setAcknowledged(true)}
      />
    );
  }

  return (
    <GameShell
      view="scene"
      heading={session.title}
      tint={scene.background.type === 'color' ? scene.background.color : undefined}
      error={error}
    >
      <GameStage
        scene={{ ...scene, choices: ready ? scene.choices : SILENT }}
        ambience={session.ambience}
        disabled={busy || guarded}
        onChoose={onChoose}
      />
      <div className="game-bar">
        <ExitLink />
        {checkpointReached ? <CheckpointToast /> : null}
      </div>
      <div className="game-text-area">
        <PagedText
          text={scene.text}
          typing={!startedRunning}
          focusOnMount={acknowledged}
          notice={resolution ? <TimeoutNotice choiceLabel={resolution.choiceLabel} /> : null}
          quiet={ready && timer !== undefined}
          onEnd={setAtEnd}
        />
      </div>
      <div className="game-sphere">
        <div className="game-orb-frame">
          <GameAvatar colorId={profile.orbColor} />
          {timer ? (
            // Montada desde que corre (programa el vencimiento); se ve cuando aparecen las opciones.
            <GameTimer
              key={timer.deadlineAt}
              timer={timer}
              receivedAt={receivedAt}
              active={ready}
              onExpire={onExpire}
            />
          ) : pendingTimer ? (
            <PendingTimer seconds={pendingTimer.seconds} />
          ) : null}
        </div>
      </div>
      <div className="game-foot">
        {bySound ? (
          // La región en vivo existe desde el principio: cada subtítulo se anuncia al añadirse.
          <div aria-live="polite">
            {gated || ready ? null : (
              <ol className="game-sounds" aria-label="Sonidos">
                {scene.choices.slice(0, heard).map((choice, index) => (
                  <li key={choice.id} data-playing={index === heard - 1 || undefined}>
                    <span className="game-sound-number">Sonido {index + 1}:</span>{' '}
                    {choice.sound?.subtitle}
                  </li>
                ))}
              </ol>
            )}
          </div>
        ) : null}
        {gated ? (
          <div className="game-gate">
            <p id={`${hintBase}-gate`}>
              {pendingTimer
                ? `Esta decisión tiene ${plural(pendingTimer.seconds, 'segundo', 'segundos')}. El reloj empieza cuando abras las opciones.`
                : 'Las opciones de esta escena suenan una tras otra.'}
            </p>
            {atEnd ? (
              <Button size="lg" aria-describedby={`${hintBase}-gate`} loading={busy} onClick={open}>
                Ver las opciones
              </Button>
            ) : (
              <p className="game-hint">Lee hasta el final para abrirlas.</p>
            )}
          </div>
        ) : null}
        {/* Siempre está (oculta hasta su momento) para que el texto no cambie de alto al abrirse. */}
        <ul
          ref={listRef}
          className="game-choices"
          aria-label="¿Qué haces?"
          tabIndex={-1}
          data-guarded={guarded || undefined}
          inert={!ready}
          style={ready ? undefined : { visibility: 'hidden' }}
        >
          {scene.choices.map((choice, index) => {
            const hintId = `${hintBase}-${choice.id}`;
            return (
              <li key={choice.id}>
                <button
                  type="button"
                  className={`option game-choice w-full text-left ${choice.locked ? 'game-choice-locked' : ''}`}
                  // Bloqueada: `aria-disabled` (no `disabled`) para que el lector de pantalla la encuentre y lea el aviso.
                  aria-disabled={choice.locked || undefined}
                  aria-describedby={choice.locked ? hintId : undefined}
                  disabled={!choice.locked && busy}
                  onClick={() => {
                    if (!choice.locked && !guarded) onChoose(choice.id);
                  }}
                >
                  {choice.sound ? <span className="game-sound-number">{index + 1}. </span> : null}
                  {choice.label}
                  {choice.locked ? (
                    <span id={hintId} className="game-hint">
                      {choice.lockedHint}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </GameShell>
  );
}
