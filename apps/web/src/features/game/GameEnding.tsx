import type { GameSessionResponse } from '@libro/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../../shared/ui/controls';
import { useGameAudio } from './GameAudio';
import { GameAvatar } from './GameAvatar';
import { GameReport } from './GameReport';
import { ExitLink, GameShell } from './GameShell';
import { GameStage } from './GameStage';
import { PagedText } from './PagedText';
import { TimeoutNotice } from './TimeoutNotice';

const CATEGORY_LABEL = {
  death: 'Fin de la partida',
  captured: 'Encierro definitivo',
  escape: 'Final',
} as const;

const noop = () => undefined;

/** ¿Queda contenido por debajo en esa caja? Sirve para insinuar que se puede seguir bajando. */
function useMoreBelow() {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!node) return;
    const check = () => setMore(node.scrollHeight - node.scrollTop - node.clientHeight > 4);
    check();
    node.addEventListener('scroll', check, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    observer?.observe(node);
    void document.fonts?.ready.then(check);
    return () => {
      node.removeEventListener('scroll', check);
      observer?.disconnect();
    };
  }, [node]);
  return [setNode, more] as const;
}

const Lines = ({ text }: { text: string }) => (
  <>
    {text
      .split('\n')
      .filter((paragraph) => paragraph.trim() !== '')
      .map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
  </>
);

/**
 * Final de la partida (cualquiera), en la misma pantalla del juego. Primero se narra la escena final; su última página es
 * el desenlace, y al llegar cambia el ambiente (lúgubre en muertes y encierro, donde la esfera desaparece; iluminado en
 * los escapes). Desde ahí se abre el informe, como una tarjeta de resultados, con «Jugar de nuevo» (mismo perfil). En
 * muertes y encierro se ofrece además volver al último punto de control, si el servidor dice que lo hay.
 */
export function GameEnding({
  session,
  error,
  onReplay,
  onRestore,
  busy,
}: {
  session: GameSessionResponse;
  error?: string | undefined;
  onReplay: () => void;
  onRestore?: (() => void) | undefined;
  busy: boolean;
}) {
  const { scene, report, profile } = session;
  const ending = scene.ending;
  const [told, setTold] = useState(false);
  const [reporting, setReporting] = useState(false);
  const reportRef = useRef<HTMLHeadingElement>(null);
  const openReportRef = useRef<HTMLButtonElement>(null);
  const reported = useRef(false);
  const [viewRef, moreBelow] = useMoreBelow();

  // El foco entra a la narración y no vuelve a moverse solo: el desenlace lo anuncia su región en vivo, sin cortar la
  // lectura.
  useEffect(() => {
    if (reporting) {
      reported.current = true;
      reportRef.current?.focus({ preventScroll: true });
    } else if (reported.current) {
      // Al volver del informe, el foco regresa al botón que lo abrió.
      openReportRef.current?.focus({ preventScroll: true });
    }
  }, [reporting]);

  // Con el desenlace suena el error (muerte o encierro) o el escape, una sola vez.
  const audio = useGameAudio();
  const cue = ending?.category === 'escape' ? 'escape' : 'error';
  useEffect(() => {
    if (!told) return;
    audio.play({ kind: cue });
    return () => audio.stop(cue);
  }, [told, cue, audio]);

  const reached = useCallback((atEnd: boolean) => {
    if (atEnd) setTold(true);
  }, []);

  if (!ending) return null;
  const gloomy = ending.category !== 'escape';
  const mood = told ? (gloomy ? 'gloomy' : 'bright') : undefined;
  const replayLabel = gloomy ? 'Reiniciar el juego' : 'Jugar de nuevo';
  const restoreButton = (size: 'md' | 'lg') =>
    gloomy && onRestore ? (
      <Button size={size} onClick={onRestore} disabled={busy}>
        Volver al último punto de control
      </Button>
    ) : null;
  const restorable = gloomy && onRestore !== undefined;

  return (
    <GameShell
      view={reporting ? 'report' : 'scene'}
      mood={mood ?? 'normal'}
      tint={scene.background.type === 'color' ? scene.background.color : undefined}
      heading={session.title}
      error={error}
    >
      <GameStage scene={scene} ambience={session.ambience} mood={mood} disabled onChoose={noop} />
      <div className="game-bar">
        <ExitLink />
      </div>
      {reporting && report ? (
        <div className="game-report-view" ref={viewRef} data-more={moreBelow || undefined}>
          <div className="game-report-head">
            <h2>{ending.title}</h2>
            <p className="game-category">{CATEGORY_LABEL[ending.category]}</p>
            <Lines text={ending.text} />
          </div>
          <GameReport report={report} gender={profile.gender} headingRef={reportRef} />
          <div className="game-report-actions">
            {restoreButton('md')}
            <Button
              variant={restorable ? 'secondary' : 'primary'}
              onClick={onReplay}
              disabled={busy}
            >
              {replayLabel}
            </Button>
            <Link to="/panel" className="btn btn-secondary">
              Volver al panel
            </Link>
            <Button variant="secondary" onClick={() => setReporting(false)}>
              Volver al desenlace
            </Button>
          </div>
        </div>
      ) : null}
      {/* La narración sigue montada bajo el informe: al volver se está en la misma página, sin reescribirse. */}
      <div className="game-text-area" hidden={reporting}>
        <PagedText
          text={scene.text}
          focusOnMount
          notice={
            session.resolution ? (
              <TimeoutNotice choiceLabel={session.resolution.choiceLabel} />
            ) : null
          }
          closing={
            <section className="game-closing">
              <h2>{ending.title}</h2>
              <p className="game-category">{CATEGORY_LABEL[ending.category]}</p>
              <Lines text={ending.text} />
              {/* La acción va con el desenlace, a continuación de su texto. */}
              <div className="game-actions game-ending-actions">
                {restoreButton('lg')}
                {report ? (
                  <Button
                    ref={openReportRef}
                    size="lg"
                    variant={restorable ? 'secondary' : 'primary'}
                    onClick={() => setReporting(true)}
                  >
                    Ver informe
                  </Button>
                ) : null}
                {gloomy || !report ? (
                  <Button
                    size="lg"
                    variant={report || restorable ? 'secondary' : 'primary'}
                    onClick={onReplay}
                    disabled={busy}
                  >
                    {replayLabel}
                  </Button>
                ) : null}
              </div>
            </section>
          }
          onEnd={reached}
        />
      </div>
      <div className="game-sphere">
        <div className="game-orb-frame">
          <GameAvatar colorId={profile.orbColor} gone={told && gloomy} />
        </div>
      </div>
    </GameShell>
  );
}
