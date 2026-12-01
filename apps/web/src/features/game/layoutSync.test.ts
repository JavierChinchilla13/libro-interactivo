import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { COLUMN_MAX_PX, COLUMN_SHARE, SHORT_COLUMN_SHARE, SHORT_HEIGHT_PX } from '@libro/game-core';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(__dirname, 'game.css'), 'utf8');

describe('la columna de lectura coincide con el modelo de la ilustradora (game-core/layout)', () => {
  it('fracción del ancho y tope en horizontal', () => {
    const match = /--game-column: min\(([\d.]+)%, ([\d.]+)rem\);/.exec(css)!;
    expect(Number(match[1]) / 100).toBeCloseTo(COLUMN_SHARE);
    expect(Number(match[2]) * 16).toBe(COLUMN_MAX_PX);
  });

  it('fracción y corte del teléfono en horizontal', () => {
    const block =
      /@media \(orientation: landscape\) and \(max-height: (\d+)px\) \{\s*\.game-screen \{[^}]*?--game-column: ([\d.]+)%;/.exec(
        css,
      )!;
    expect(Number(block[1])).toBe(SHORT_HEIGHT_PX);
    expect(Number(block[2]) / 100).toBeCloseTo(SHORT_COLUMN_SHARE);
  });
});
