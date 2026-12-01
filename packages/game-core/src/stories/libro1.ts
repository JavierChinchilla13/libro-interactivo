import type { Ending, Scene, SceneChoice, SceneLayer, Story } from '../types.js';

/**
 * Historia de MUESTRA sin estado (un paseo hasta un faro), inventada para probar el motor y las pantallas: no tiene
 * relación con ningún libro. Todo el texto es `[PLACEHOLDER]`; la historia real de cada libro se carga desde un archivo
 * local que nunca se versiona. Las capas son siluetas de color originales, sin derechos de terceros.
 *
 * Forma del árbol: una cadena de cruces; en cada uno, una opción avanza y las demás terminan en un final `failed`
 * (pantalla de reintento reutilizable). Un solo final `completed`.
 */

const bg = (color: string): Scene['background'] => ({ type: 'color', color });

let layerCount = 0;
const shape = (
  shapeName: 'circle' | 'rect' | 'triangle',
  color: string,
  x: number,
  y: number,
  width: number,
  extra: Partial<SceneLayer> = {},
): SceneLayer =>
  ({
    id: `l${(layerCount += 1)}`,
    kind: 'shape',
    shape: shapeName,
    color,
    x,
    y,
    width,
    ...extra,
  }) as SceneLayer;

const choice = (
  id: string,
  label: string,
  nextSceneId: string,
  hotspot?: SceneChoice['hotspot'],
): SceneChoice => ({
  id,
  label: `[PLACEHOLDER] ${label}`,
  nextSceneId,
  ...(hotspot ? { hotspot } : {}),
});

const scene = (
  id: string,
  title: string,
  background: string,
  text: string,
  layers: SceneLayer[],
  choices: SceneChoice[],
): Scene => ({
  id,
  title: `[PLACEHOLDER] ${title}`,
  background: bg(background),
  layers,
  text: `[PLACEHOLDER] ${text}`,
  choices,
});

const ending = (id: string, endingKey: string, text: string, background: string): Scene => ({
  id,
  background: bg(background),
  layers: [shape('circle', 'rgba(255,255,255,0.08)', 50, 45, 40, { animation: { type: 'pulse' } })],
  text: `[PLACEHOLDER] ${text}`,
  choices: [],
  endingKey,
});

const scenes: Scene[] = [
  scene(
    'muelle',
    'El muelle',
    '#0b1a33',
    'Estás en un muelle de madera. Al fondo se ve un faro encendido.',
    [
      shape('rect', '#1c3a63', 50, 82, 80),
      shape('circle', '#ffcb66', 78, 18, 8, { animation: { type: 'pulse', durationMs: 3200 } }),
    ],
    [
      choice('playa', 'Caminar por la playa', 'dunas', { x: 6, y: 40, w: 40, h: 46 }),
      choice('nadar', 'Cruzar a nado', 'fin-marea', { x: 56, y: 40, w: 38, h: 46 }),
    ],
  ),
  scene(
    'dunas',
    'Las dunas',
    '#10203b',
    'La arena sube en dunas. Hay un sendero marcado y una hondonada en sombra.',
    [
      shape('triangle', '#26567a', 26, 62, 30, { animation: { type: 'drift', durationMs: 9000 } }),
      shape('triangle', '#1c3a63', 72, 64, 36),
    ],
    [
      choice('sendero', 'Seguir el sendero', 'puente', { x: 10, y: 24, w: 34, h: 52 }),
      choice('hondonada', 'Bajar a la hondonada', 'fin-niebla', { x: 56, y: 30, w: 36, h: 52 }),
    ],
  ),
  scene(
    'puente',
    'El puente de cuerdas',
    '#0c2a22',
    'Un puente de cuerdas se mece sobre el agua. Se puede cruzar con calma o corriendo.',
    [
      shape('rect', '#2f7d62', 50, 60, 70, { animation: { type: 'sway', durationMs: 4800 } }),
      shape('circle', '#7fb69c', 50, 20, 7, { animation: { type: 'float', durationMs: 5200 } }),
    ],
    [
      choice('calma', 'Cruzar con calma', 'escalera', { x: 14, y: 46, w: 34, h: 36 }),
      choice('correr', 'Cruzar corriendo', 'fin-tablon', { x: 54, y: 46, w: 34, h: 36 }),
      choice('rodear', 'Rodear por las rocas', 'fin-rocas', { x: 34, y: 8, w: 32, h: 28 }),
    ],
  ),
  scene(
    'escalera',
    'La escalera del faro',
    '#1a1a2e',
    'La puerta del faro está abierta. Se sube por la escalera o colgado de la polea.',
    [
      shape('rect', '#2b2b4a', 50, 54, 24),
      shape('circle', '#ffcb66', 50, 16, 10, { animation: { type: 'pulse', durationMs: 1800 } }),
    ],
    [
      choice('subir', 'Subir por la escalera', 'fin-faro', { x: 8, y: 26, w: 34, h: 56 }),
      choice('polea', 'Subir con la polea', 'fin-cable', { x: 58, y: 26, w: 34, h: 56 }),
    ],
  ),
  ending('fin-faro', 'faro', 'Llegas a lo alto del faro y ves toda la costa.', '#0d3b4f'),
  ending('fin-marea', 'marea', 'La marea te devuelve a la orilla.', '#2a0f14'),
  ending('fin-niebla', 'niebla', 'La niebla te hace perder el camino.', '#2a0f14'),
  ending('fin-tablon', 'tablon', 'Un tablón cede y se acaba el paseo.', '#2a0f14'),
  ending('fin-rocas', 'rocas', 'Las rocas no dejan pasar.', '#2a0f14'),
  ending('fin-cable', 'cable', 'La polea se queda a medio camino.', '#2a0f14'),
];

const failed = (key: string, title: string): Ending => ({
  key,
  kind: 'failed',
  title: `[PLACEHOLDER] ${title}`,
  text: '[PLACEHOLDER] No lo lograste esta vez.',
});

export const libro1Story: Story = {
  title: '[PLACEHOLDER] Juego de muestra: el faro',
  startSceneId: 'muelle',
  scenes,
  endings: [
    {
      key: 'faro',
      kind: 'completed',
      title: '[PLACEHOLDER] En lo alto',
      text: '[PLACEHOLDER] Lograste llegar al faro.',
    },
    failed('marea', 'Marea'),
    failed('niebla', 'Niebla'),
    failed('tablon', 'Tablón'),
    failed('rocas', 'Rocas'),
    failed('cable', 'Cable'),
  ],
};
