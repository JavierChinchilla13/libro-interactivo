import { describe, expect, it } from 'vitest';
import {
  columnWidth,
  commonZone,
  ejemploEstadoStory,
  hiddenHotspots,
  STAGE_LAYOUTS,
  visibleZone,
  type Story,
} from './index.js';

const layout = (id: string) => STAGE_LAYOUTS.find((candidate) => candidate.id === id)!;

describe('zona visible de la imagen', () => {
  it('en 16:9 no se recorta nada y la columna tapa su parte izquierda', () => {
    expect(visibleZone(layout('1280x720'))).toEqual({ left: 56, right: 100, top: 0, bottom: 100 });
    // En pantallas muy anchas la columna tiene tope: tapa menos.
    expect(columnWidth(layout('2560x1440'))).toBe(896);
    expect(visibleZone(layout('2560x1440')).left).toBe(35);
  });

  it('en teléfono horizontal se recorta arriba y abajo', () => {
    const zone = visibleZone(layout('740x360'));
    expect(zone.left).toBe(56.5);
    expect(zone.top).toBeGreaterThan(5);
    expect(zone.bottom).toBe(Math.round((100 - zone.top) * 10) / 10);
  });

  it('en vertical no hay columna: la franja recorta por los lados o por arriba y abajo', () => {
    const zone = visibleZone(layout('390x844'));
    expect(columnWidth(layout('390x844'))).toBe(0);
    expect(zone.left).toBe(Math.round((100 - zone.right) * 10) / 10);
    expect(zone.top).toBeGreaterThanOrEqual(0);
  });

  it('la zona común es la que se ve en todas', () => {
    const landscape = STAGE_LAYOUTS.filter((candidate) => candidate.width > candidate.height);
    const zone = commonZone(landscape);
    for (const candidate of landscape) {
      const own = visibleZone(candidate);
      expect(zone.left).toBeGreaterThanOrEqual(own.left);
      expect(zone.right).toBeLessThanOrEqual(own.right);
      expect(zone.top).toBeGreaterThanOrEqual(own.top);
      expect(zone.bottom).toBeLessThanOrEqual(own.bottom);
    }
  });

  it('señala las zonas clicables tapadas, solo con ids', () => {
    const story: Story = structuredClone(ejemploEstadoStory);
    const scene = story.scenes[0]!;
    scene.choices[0]!.hotspot = { x: 5, y: 40, w: 10, h: 10 };
    scene.choices[1]!.hotspot = { x: 75, y: 40, w: 10, h: 10 };
    const hidden = hiddenHotspots(story, [layout('1280x720')]);
    expect(hidden).toEqual([
      { sceneId: scene.id, choiceId: scene.choices[0]!.id, layouts: ['1280x720'] },
    ]);
    expect(JSON.stringify(hidden)).not.toContain('PLACEHOLDER');
  });
});
