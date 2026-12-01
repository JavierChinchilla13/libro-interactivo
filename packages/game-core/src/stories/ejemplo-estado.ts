import type { Scene, Story } from '../types.js';

/**
 * Historia de EJEMPLO con estado (12 escenas), totalmente original y con texto `[PLACEHOLDER]`: sirve para probar el motor
 * y las pantallas sin el contenido real de la autora (que es inédito y nunca entra al repo). Usa:
 *
 * - temporizador (`inicio` 10 s, `pasillo` 5 s y `sala` 10 s);
 * - un objeto que desbloquea una decisión (`tarjeta` abre la puerta de la sala; el `mapa` abre el túnel del sótano);
 * - una decisión que exige cero detecciones (la puerta de la sala);
 * - detecciones: `pasillo` y `azotea` son escenas de detección; la 1.ª es solo un aviso, la 2.ª manda a la celda; de la
 *   celda se sale por `esperar` hacia el `sotano`; una detección más (`azotea`) es el encierro definitivo;
 * - variantes de género `{viajero|viajera|neutro}` en texto, decisiones, avisos y finales;
 * - los tres tipos de final: `death`, `captured` y `escape`.
 *
 * Camino de escape: inicio → sala (tarjeta) → puerta de la sala (0 detecciones) → salida.
 */
const bg = (color: string): Scene['background'] => ({ type: 'color', color });

const orb = (
  id: string,
  color: string,
  x: number,
  y: number,
  width: number,
): Scene['layers'][number] => ({
  id,
  kind: 'shape',
  shape: 'circle',
  color,
  x,
  y,
  width,
  animation: { type: 'float', durationMs: 6000 },
});

export const ejemploEstadoStory: Story = {
  title: '[PLACEHOLDER] Juego de ejemplo con estado',
  schemaVersion: 2,
  startSceneId: 'inicio',
  lockedHintTemplate: 'Necesitas: {objeto}',
  welcome: '[PLACEHOLDER] Bienvenida de ejemplo.\n[PLACEHOLDER] Segundo párrafo de ejemplo.',
  modeQuestion: {
    prompt: '[PLACEHOLDER] Elige el trato que prefieras.',
    options: [
      { gender: 'viajero', label: '[PLACEHOLDER] Trato A' },
      { gender: 'viajera', label: '[PLACEHOLDER] Trato B' },
      { gender: 'neutro', label: '[PLACEHOLDER] Trato C' },
    ],
  },
  profiles: [
    {
      id: 'escaped-after-jail',
      name: '[PLACEHOLDER] Perfil 1 {listo|lista|a punto}',
      message: '[PLACEHOLDER] Saliste después de estar preso.',
    },
    {
      id: 'escaped-unseen',
      name: '[PLACEHOLDER] Perfil 2',
      message: '[PLACEHOLDER] Ningún sensor te registró.',
    },
    {
      id: 'escaped-with-items',
      name: '[PLACEHOLDER] Perfil 3',
      message: '[PLACEHOLDER] Saliste con algo en los bolsillos.',
    },
    {
      id: 'escaped-without-items',
      name: '[PLACEHOLDER] Perfil 4',
      message: '[PLACEHOLDER] Saliste con las manos vacías.',
    },
    {
      id: 'not-escaped',
      name: '[PLACEHOLDER] Perfil 5',
      message: '[PLACEHOLDER] Esta vez no hubo salida.',
    },
  ],
  woundedLabel: '{herido|herida|con una herida}',
  items: [
    { id: 'tarjeta', name: 'la tarjeta', kind: 'card' },
    { id: 'mapa', name: 'el mapa', kind: 'map' },
  ],
  detection: {
    threshold: 2,
    jailSceneId: 'celda',
    jailExitChoiceIds: ['esperar'],
    lockedSceneId: 'encierro',
    caughtLabel: '[PLACEHOLDER] Te han visto: continuar',
  },
  scenes: [
    {
      id: 'inicio',
      title: '[PLACEHOLDER] Inicio',
      background: bg('#0d2748'),
      layers: [orb('a', '#2d6cb5', 30, 60, 18), orb('b', '#7d6bd6', 70, 45, 12)],
      text: '[PLACEHOLDER] Despiertas en un observatorio. Eres {un viajero|una viajera|alguien} que no recuerda cómo llegó. Hay un pasillo, una sala y un frasco brillante.',
      timerSeconds: 10,
      choices: [
        { id: 'pasillo', label: '[PLACEHOLDER] Ir al pasillo', nextSceneId: 'pasillo' },
        { id: 'sala', label: '[PLACEHOLDER] Entrar a la sala', nextSceneId: 'sala' },
        { id: 'frasco', label: '[PLACEHOLDER] Beber del frasco', nextSceneId: 'muerte' },
      ],
    },
    {
      id: 'pasillo',
      title: '[PLACEHOLDER] Pasillo',
      background: bg('#10304f'),
      layers: [orb('c', '#c2d86b', 50, 50, 10)],
      text: '[PLACEHOLDER] Una luz roja te recorre. Un sensor te ha detectado. Estás {cansado|cansada|con cansancio}, pero sigues.',
      timerSeconds: 5,
      effects: { detection: true },
      choices: [
        { id: 'seguir', label: '[PLACEHOLDER] Seguir adelante', nextSceneId: 'archivo' },
        { id: 'volver', label: '[PLACEHOLDER] Volver atrás', nextSceneId: 'sala' },
      ],
    },
    {
      id: 'sala',
      title: '[PLACEHOLDER] Sala',
      background: bg('#162b45'),
      layers: [orb('d', '#d6a86b', 25, 55, 14)],
      text: '[PLACEHOLDER] Sobre una mesa hay una tarjeta. Al fondo, una puerta con lector.',
      timerSeconds: 10,
      effects: { grantItem: ['tarjeta'] },
      choices: [
        {
          id: 'puerta',
          label: '[PLACEHOLDER] Abrir la puerta del lector',
          nextSceneId: 'salida',
          requires: { items: ['tarjeta'], maxDetections: 0 },
          lockedHint: '[PLACEHOLDER] Necesitas la tarjeta y que nadie te haya detectado',
        },
        { id: 'pasillo', label: '[PLACEHOLDER] Ir al pasillo', nextSceneId: 'pasillo' },
      ],
    },
    {
      id: 'archivo',
      title: '[PLACEHOLDER] Archivo',
      background: bg('#1c2a3d'),
      layers: [],
      text: '[PLACEHOLDER] Encuentras un mapa del lugar y a una doctora que te mira en silencio.',
      effects: { grantItem: ['mapa'], meet: ['doctora'] },
      choices: [
        { id: 'regresar', label: '[PLACEHOLDER] Regresar al pasillo', nextSceneId: 'pasillo' },
        {
          id: 'lateral',
          label: '[PLACEHOLDER] Salir por la puerta lateral',
          nextSceneId: 'salida',
          requires: { items: ['tarjeta'] },
        },
      ],
    },
    {
      id: 'celda',
      title: '[PLACEHOLDER] Celda',
      background: bg('#08121f'),
      layers: [],
      text: '[PLACEHOLDER] Estás encerrad{o|a|e} en una celda. Solo tendrás una oportunidad.',
      choices: [
        { id: 'esperar', label: '[PLACEHOLDER] Esperar al guardia', nextSceneId: 'sotano' },
        { id: 'forzar', label: '[PLACEHOLDER] Forzar la cerradura', nextSceneId: 'forcejeo' },
      ],
    },
    {
      id: 'forcejeo',
      title: '[PLACEHOLDER] Forcejeo',
      background: bg('#241420'),
      layers: [],
      text: '[PLACEHOLDER] La cerradura cede, pero quedas {herido|herida|con una herida}.',
      effects: { wound: true },
      choices: [
        {
          id: 'continuar',
          label: '[PLACEHOLDER] Continuar',
          nextSceneId: 'muerte-celda',
          auto: true,
        },
      ],
    },
    {
      id: 'sotano',
      title: '[PLACEHOLDER] Sótano',
      background: bg('#13263a'),
      layers: [],
      text: '[PLACEHOLDER] Estás en un sótano con una escalera y una rejilla.',
      choices: [
        { id: 'subir', label: '[PLACEHOLDER] Subir la escalera', nextSceneId: 'azotea' },
        {
          id: 'tunel',
          label: '[PLACEHOLDER] Seguir el túnel del mapa',
          nextSceneId: 'salida',
          requires: { items: ['mapa'] },
        },
      ],
    },
    {
      id: 'azotea',
      title: '[PLACEHOLDER] Azotea',
      background: bg('#0b1b30'),
      layers: [],
      text: '[PLACEHOLDER] Un foco te ilumina: otra detección.',
      effects: { detection: true },
      choices: [{ id: 'correr', label: '[PLACEHOLDER] Correr', nextSceneId: 'salida' }],
    },
    {
      id: 'salida',
      title: '[PLACEHOLDER] Salida',
      background: bg('#16406a'),
      layers: [orb('e', '#6bd6c2', 50, 50, 20)],
      text: '[PLACEHOLDER] Cruzas la puerta y respiras aire fresco.',
      choices: [],
      endingKey: 'escape-ejemplo',
    },
    {
      id: 'muerte',
      title: '[PLACEHOLDER] Fin',
      background: bg('#3a1424'),
      layers: [],
      text: '[PLACEHOLDER] Algo salió muy mal.',
      choices: [],
      endingKey: 'muerte-ejemplo',
    },
    {
      id: 'muerte-celda',
      title: '[PLACEHOLDER] Fin junto a la celda',
      background: bg('#2c101c'),
      layers: [],
      text: '[PLACEHOLDER] No llegas lejos.',
      choices: [],
      endingKey: 'muerte-ejemplo',
    },
    {
      id: 'encierro',
      title: '[PLACEHOLDER] Encierro',
      background: bg('#050a12'),
      layers: [],
      text: '[PLACEHOLDER] La puerta se cierra para siempre.',
      choices: [],
      endingKey: 'encierro-ejemplo',
    },
  ],
  endings: [
    {
      key: 'escape-ejemplo',
      kind: 'completed',
      category: 'escape',
      result: '[PLACEHOLDER] Escapaste del observatorio',
      title: '[PLACEHOLDER] ¡{Saliste|Saliste|Lograste salir}!',
      text: '[PLACEHOLDER] Escapas del observatorio.',
    },
    {
      key: 'muerte-ejemplo',
      kind: 'failed',
      category: 'death',
      result: '[PLACEHOLDER] No sobreviviste',
      title: '[PLACEHOLDER] Fin de la partida',
      text: '[PLACEHOLDER] Puedes intentarlo otra vez.',
    },
    {
      key: 'encierro-ejemplo',
      kind: 'failed',
      category: 'captured',
      result: '[PLACEHOLDER] Quedaste en el encierro',
      title: '[PLACEHOLDER] Encierro definitivo',
      text: '[PLACEHOLDER] Nadie volvió a verte.',
    },
  ],
};
