import type { GameSessionResponse, PublicGameScene } from '@libro/shared';
import { useState, type CSSProperties } from 'react';
import { thumbUrl } from '../../shared/lib/cloudinary';

type Layer = PublicGameScene['layers'][number];

const SHAPE_CLASS = {
  circle: 'game-shape-circle',
  rect: 'game-shape-rect',
  triangle: 'game-shape-triangle',
};

/** Una capa: el contenedor se posiciona (x, y, ancho en %) y la figura interior es la que se anima (transform). */
function SceneLayerView({ layer }: { layer: Layer }) {
  const animation = layer.animation;
  const style: CSSProperties = {
    left: `${layer.x}%`,
    top: `${layer.y}%`,
    width: `${layer.width}%`,
    zIndex: layer.zIndex ?? 0,
  };
  const motion: CSSProperties | undefined = animation
    ? ({
        '--game-duration': `${animation.durationMs ?? 5000}ms`,
        '--game-delay': `${animation.delayMs ?? 0}ms`,
      } as CSSProperties)
    : undefined;
  return (
    <div aria-hidden="true" className="game-layer" style={style}>
      <div
        className={animation ? `game-anim game-anim-${animation.type}` : undefined}
        style={motion}
      >
        {layer.kind === 'image' ? (
          <img
            src={thumbUrl(layer.image.url, 960)}
            alt=""
            width={layer.image.width}
            height={layer.image.height}
            draggable={false}
            className="block h-auto w-full select-none"
          />
        ) : (
          <div
            className={SHAPE_CLASS[layer.shape]}
            style={{ background: layer.color, aspectRatio: String(layer.aspect ?? 1) }}
          />
        )}
      </div>
    </div>
  );
}

/** Ambiente de un final: el lúgubre (muertes y encierro) o el iluminado (escapes). */
export type GameMood = 'gloomy' | 'bright';

const imageBackground = (url: string): CSSProperties => ({
  backgroundImage: `url(${thumbUrl(url, 1920)})`,
  backgroundSize: 'cover',
  backgroundPosition: 'center',
});

/**
 * El escenario de una escena: un plano 16:9 que cubre su hueco (lo que sobra se recorta por los lados o por arriba y
 * abajo), con el fondo, las capas ilustradas (animación solo de transform/opacity) y las zonas clicables en % del plano,
 * así siguen alineadas con la imagen en cualquier pantalla. Las zonas son un atajo para ratón y táctil; los botones
 * siempre existen, así que teclado y lectores de pantalla nunca dependen de ellas. Sin imagen de la historia se ve el
 * ambiente de la pantalla. El cambio de ambiente es una capa encima: la imagen de la historia o un tinte.
 */
export function GameStage({
  scene,
  ambience,
  mood,
  disabled,
  onChoose,
}: {
  scene: PublicGameScene;
  ambience?: GameSessionResponse['ambience'];
  mood?: GameMood | undefined;
  disabled: boolean;
  onChoose: (choiceId: string) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  // La imagen propia de la escena manda; si no trae, la imagen general de la historia.
  const image =
    scene.background.type === 'image' ? scene.background.image.url : ambience?.general?.url;
  return (
    <>
      {image ? (
        // Detrás de todo: en vertical el plano ocupa una franja y esta copia atenuada cubre el resto de la pantalla.
        <div aria-hidden="true" className="game-art-fill" style={imageBackground(image)} />
      ) : null}
      <div className="game-art" data-image={image ? true : undefined}>
        <div
          key={scene.id}
          className="game-stage game-scene-in"
          style={image ? imageBackground(image) : undefined}
          role="img"
          aria-label={scene.title ?? 'Escena del juego'}
        >
          {scene.layers.map((layer) => (
            <SceneLayerView key={layer.id} layer={layer} />
          ))}
          {mood ? (
            <div
              aria-hidden="true"
              className="game-mood"
              data-mood={mood}
              data-image={ambience?.mood ? true : undefined}
              style={ambience?.mood ? imageBackground(ambience.mood.url) : undefined}
            />
          ) : null}
          {scene.choices.map((choice) =>
            choice.hotspot && !choice.locked ? (
              <button
                key={choice.id}
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                disabled={disabled}
                className="game-hotspot"
                style={{
                  left: `${choice.hotspot.x}%`,
                  top: `${choice.hotspot.y}%`,
                  width: `${choice.hotspot.w}%`,
                  height: `${choice.hotspot.h}%`,
                }}
                onClick={() => onChoose(choice.id)}
                onPointerEnter={() => setHovered(choice.id)}
                onPointerLeave={() =>
                  setHovered((current) => (current === choice.id ? null : current))
                }
              >
                <span
                  className="game-hotspot-label"
                  data-visible={hovered === choice.id || undefined}
                >
                  {choice.label}
                </span>
              </button>
            ) : null,
          )}
        </div>
      </div>
    </>
  );
}
