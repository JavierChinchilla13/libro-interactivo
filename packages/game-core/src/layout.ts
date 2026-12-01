/**
 * Qué parte de la imagen de una escena queda a la vista, para quien ilustra. La imagen es 16:9 y cubre su hueco en la
 * pantalla del juego: lo que sobra se recorta por los lados o por arriba y abajo. En horizontal ocupa toda la pantalla y
 * la columna de lectura tapa su parte izquierda; en vertical ocupa una franja bajo la barra, sin nada encima salvo la
 * esfera. Las medidas DEBEN coincidir con la hoja de estilos del juego (una prueba lo comprueba).
 */
import type { Story } from './types.js';

/** La columna de lectura en horizontal: fracción del ancho, con un tope en px; y la del teléfono en horizontal. */
export const COLUMN_SHARE = 0.56;
export const COLUMN_MAX_PX = 896;
export const SHORT_COLUMN_SHARE = 0.565;
/** Hasta este alto, un horizontal se trata como teléfono. */
export const SHORT_HEIGHT_PX = 500;

export interface StageLayout {
  id: string;
  width: number;
  height: number;
  /** Alto del hueco de la imagen: en horizontal toda la pantalla; en vertical, la franja de la escena (medida). */
  stageHeight: number;
}

export const STAGE_LAYOUTS: readonly StageLayout[] = [
  { id: '1920x1080', width: 1920, height: 1080, stageHeight: 1080 },
  { id: '2560x1440', width: 2560, height: 1440, stageHeight: 1440 },
  { id: '1280x720', width: 1280, height: 720, stageHeight: 720 },
  { id: '740x360', width: 740, height: 360, stageHeight: 360 },
  { id: '390x844', width: 390, height: 844, stageHeight: 187 },
  { id: '320x640', width: 320, height: 640, stageHeight: 88 },
];

const isPortrait = (layout: StageLayout) => layout.height > layout.width;

/** Ancho que tapa la columna de lectura (0 en vertical: va debajo de la imagen). */
export function columnWidth(layout: StageLayout): number {
  if (isPortrait(layout)) return 0;
  if (layout.height <= SHORT_HEIGHT_PX) return layout.width * SHORT_COLUMN_SHARE;
  return Math.min(layout.width * COLUMN_SHARE, COLUMN_MAX_PX);
}

/** Un rectángulo en % de la imagen. */
export interface Zone {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const round = (value: number) => Math.round(value * 10) / 10;

/** La parte de la imagen que se ve sin nada que la tape. */
export function visibleZone(layout: StageLayout): Zone {
  const planeWidth = Math.max(layout.width, (layout.stageHeight * 16) / 9);
  const planeHeight = (planeWidth * 9) / 16;
  const cropX = (planeWidth - layout.width) / 2;
  const cropY = (planeHeight - layout.stageHeight) / 2;
  return {
    left: round(((cropX + columnWidth(layout)) / planeWidth) * 100),
    right: round(((cropX + layout.width) / planeWidth) * 100),
    top: round((cropY / planeHeight) * 100),
    bottom: round(((cropY + layout.stageHeight) / planeHeight) * 100),
  };
}

/** La zona que se ve en todas esas pantallas a la vez. */
export function commonZone(layouts: readonly StageLayout[]): Zone {
  const zones = layouts.map(visibleZone);
  return {
    left: Math.max(...zones.map((zone) => zone.left)),
    right: Math.min(...zones.map((zone) => zone.right)),
    top: Math.max(...zones.map((zone) => zone.top)),
    bottom: Math.min(...zones.map((zone) => zone.bottom)),
  };
}

export interface HiddenHotspot {
  sceneId: string;
  choiceId: string;
  /** Pantallas en las que el centro de la zona clicable queda tapado o recortado. */
  layouts: string[];
}

/** Zonas clicables cuyo centro no se ve en alguna pantalla. Devuelve solo ids: nada de texto de la historia. */
export function hiddenHotspots(
  story: Story,
  layouts: readonly StageLayout[] = STAGE_LAYOUTS,
): HiddenHotspot[] {
  return story.scenes.flatMap((scene) =>
    scene.choices.flatMap((choice) => {
      const spot = choice.hotspot;
      if (!spot) return [];
      const x = spot.x + spot.w / 2;
      const y = spot.y + spot.h / 2;
      const hidden = layouts.filter((layout) => {
        const zone = visibleZone(layout);
        return x < zone.left || x > zone.right || y < zone.top || y > zone.bottom;
      });
      return hidden.length > 0
        ? [{ sceneId: scene.id, choiceId: choice.id, layouts: hidden.map((layout) => layout.id) }]
        : [];
    }),
  );
}
