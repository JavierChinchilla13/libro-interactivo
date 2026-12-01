import { GAME_ORB_COLORS } from '@libro/shared';
import type { CSSProperties } from 'react';

/** Tono (0-360) de un color de la lista; si el id no existe, el primero (nunca se rompe por un dato viejo). */
export function orbHue(colorId: string): number {
  return (GAME_ORB_COLORS.find((color) => color.id === colorId) ?? GAME_ORB_COLORS[0]).hue;
}

/**
 * La esfera hecha SOLO con CSS: la de respaldo del avatar (mientras carga el lienzo o si no lo hay) y la muestra de cada
 * color al elegirlo. El color sale de una variable (`--orb-hue`). Es decorativa: el color se dice con texto donde
 * importa. Con «reducir movimiento» queda estática.
 */
export function GameOrb({ colorId, className = '' }: { colorId: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`game-orb ${className}`}
      style={{ '--orb-hue': orbHue(colorId) } as CSSProperties}
    />
  );
}
