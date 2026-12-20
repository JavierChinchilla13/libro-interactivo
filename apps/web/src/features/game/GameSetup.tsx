import {
  GAME_GENDERS,
  GAME_NO_RUSH_ENABLED,
  GAME_ORB_COLORS,
  type GameIntro,
  type GameStartRequest,
} from '@libro/shared';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../shared/ui/controls';
import { GameAvatar } from './GameAvatar';
import { GameOrb } from './GameOrb';
import { ExitLink, GameShell } from './GameShell';
import { PagedText } from './PagedText';

const GENDER_LABEL: Record<(typeof GAME_GENDERS)[number], string> = {
  viajero: 'Viajero',
  viajera: 'Viajera',
  neutro: 'Neutro',
};
const DEFAULT_OPTIONS = GAME_GENDERS.map((gender) => ({ gender, label: GENDER_LABEL[gender] }));

/**
 * Antes de la primera escena: la bienvenida de la historia y, después, cómo se cuenta (la pregunta de modo, con los
 * textos de la historia), si se juega sin límite de tiempo (accesibilidad) y, junto a la esfera, su color. Una historia
 * sin bienvenida o sin pregunta usa los textos genéricos. El servidor valida y guarda el perfil.
 */
export function GameSetup({
  intro,
  onStart,
  pending,
  error,
}: {
  intro?: GameIntro | undefined;
  onStart: (profile: GameStartRequest) => void;
  pending: boolean;
  error?: string | undefined;
}) {
  const [welcoming, setWelcoming] = useState(() => Boolean(intro?.welcome));
  const [gender, setGender] = useState<GameStartRequest['gender']>('neutro');
  const [orbColor, setOrbColor] = useState<string>(GAME_ORB_COLORS[0].id);
  const [noTimeLimit, setNoTimeLimit] = useState(false);
  // «Continuar» sale en la última página de la bienvenida.
  const [welcomeRead, setWelcomeRead] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Al pasar de la bienvenida a la elección, el foco va al título nuevo.
  const [startedOnWelcome] = useState(welcoming);
  useEffect(() => {
    if (startedOnWelcome && !welcoming) headingRef.current?.focus();
  }, [startedOnWelcome, welcoming]);

  const question = intro?.modeQuestion;
  if (welcoming && intro) {
    return (
      <GameShell view="setup" error={error}>
        <div className="game-bar">
          <ExitLink />
        </div>
        <section aria-labelledby="game-welcome-title" className="game-text-area game-welcome">
          <PagedText
            text={intro.welcome ?? ''}
            typing={false}
            regionLabel="Bienvenida"
            onEnd={setWelcomeRead}
            lead={<h1 id="game-welcome-title">{intro.title}</h1>}
            actions={
              <Button
                size="lg"
                style={welcomeRead ? undefined : { visibility: 'hidden' }}
                onClick={() => setWelcoming(false)}
              >
                Continuar
              </Button>
            }
          />
        </section>
        <div className="game-sphere">
          <div className="game-orb-frame">
            <GameAvatar colorId={orbColor} />
          </div>
        </div>
      </GameShell>
    );
  }

  return (
    <GameShell view="setup" error={error}>
      <form
        className="game-form"
        onSubmit={(event) => {
          event.preventDefault();
          onStart({ gender, orbColor, noTimeLimit: GAME_NO_RUSH_ENABLED && noTimeLimit });
        }}
      >
        <div className="game-bar">
          <ExitLink />
        </div>
        <div className="game-text-area">
          <div className="game-mode">
            <div>
              <h1 ref={headingRef} tabIndex={-1}>
                Antes de empezar
              </h1>
              <p className="game-hint">
                {question
                  ? 'Elige tu trato y el color de tu esfera.'
                  : 'Elige cómo quieres que te llame la historia y el color de tu esfera.'}
              </p>
            </div>

            <fieldset className="game-fieldset">
              <legend>{question?.prompt ?? '¿Cómo te cuenta la historia?'}</legend>
              <div className="game-options-row">
                {(question?.options ?? DEFAULT_OPTIONS).map((option) => (
                  <label key={option.gender} className="option game-setup-option">
                    <input
                      type="radio"
                      name="gender"
                      value={option.gender}
                      checked={gender === option.gender}
                      onChange={() => setGender(option.gender)}
                    />
                    <span>{option.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {GAME_NO_RUSH_ENABLED ? (
              <label className="game-check">
                <input
                  type="checkbox"
                  checked={noTimeLimit}
                  onChange={(event) => setNoTimeLimit(event.target.checked)}
                />
                <span>
                  Sin límite de tiempo
                  <span className="game-hint">
                    Algunas decisiones tienen cuenta regresiva. Con esta opción las tomas sin prisa;
                    queda anotado en tu informe.
                  </span>
                </span>
              </label>
            ) : null}
          </div>
        </div>
        <div className="game-sphere">
          <div className="game-orb-frame">
            <GameAvatar colorId={orbColor} />
          </div>
        </div>
        {/* Después del trato y de la casilla, también con el teclado; en pantalla, junto a la esfera. */}
        <div className="game-colors-area">
          <fieldset className="game-fieldset game-colors">
            <legend className="sr-only">Color de tu esfera</legend>
            <div className="game-options-row">
              {GAME_ORB_COLORS.map((color) => (
                <label key={color.id} className="option game-setup-option">
                  <input
                    type="radio"
                    name="orbColor"
                    value={color.id}
                    checked={orbColor === color.id}
                    onChange={() => setOrbColor(color.id)}
                  />
                  <GameOrb colorId={color.id} className="game-orb-chip" />
                  {color.label}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="game-foot">
          <div className="game-gate">
            <Button type="submit" size="lg" loading={pending}>
              Empezar
            </Button>
          </div>
        </div>
      </form>
    </GameShell>
  );
}
