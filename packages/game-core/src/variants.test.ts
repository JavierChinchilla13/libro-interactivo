import { describe, expect, it } from 'vitest';
import {
  applyChoice,
  applyTimeout,
  CAUGHT_CHOICE_ID,
  dropFirstSentence,
  initialState,
  matchesCondition,
  stateAt,
  toPublicScene,
  validateStory,
  type GameState,
  type Scene,
  type Story,
} from './index.js';

/** Historia INVENTADA (todo es [PLACEHOLDER]) para probar variantes, prefijos y aviso. */
const bg = { type: 'color', color: '#101018' } as const;
const scene = (id: string, text: string, rest: Partial<Scene> = {}): Scene => ({
  id,
  background: bg,
  layers: [],
  text,
  choices: [],
  ...rest,
});

const base = (): Story => ({
  title: '[PLACEHOLDER] Historia de prueba',
  schemaVersion: 2,
  startSceneId: 'inicio',
  items: [{ id: 'llave', name: '[PLACEHOLDER] Llave' }],
  detection: {
    threshold: 2,
    jailSceneId: 'celda',
    jailExitChoiceIds: ['salir'],
    lockedSceneId: 'encierro',
  },
  scenes: [
    scene('inicio', '[PLACEHOLDER] Inicio.', {
      choices: [
        { id: 'a', label: 'A', nextSceneId: 'pasillo' },
        { id: 'b', label: 'B', nextSceneId: 'ducto' },
      ],
    }),
    scene('pasillo', '[PLACEHOLDER] Pasillo.', {
      effects: { detection: true, grantItem: ['llave'] },
      timerSeconds: 5,
      choices: [
        { id: 'go', label: 'Ir', nextSceneId: 'sala' },
        { id: 'back', label: 'Volver', nextSceneId: 'inicio' },
      ],
    }),
    scene('ducto', '[PLACEHOLDER] Ducto.', {
      effects: { detection: true },
      choices: [{ id: 'go', label: 'Ir', nextSceneId: 'sala' }],
    }),
    scene('sala', '[PLACEHOLDER] Primera oración. Segunda oración. Tercera.', {
      variants: [
        { when: { jailUsed: true }, dropFirstSentence: true },
        { when: { detections: { eq: 1 } }, text: '[PLACEHOLDER] Sala con una detección.' },
      ],
      prefix: [
        { when: { fromScene: ['celda'] }, text: '[PLACEHOLDER] Vuelves de la celda.' },
        { when: { fromScene: ['pasillo'] }, text: '[PLACEHOLDER] Puente del pasillo.' },
        {
          when: { viaChoice: [{ sceneId: 'ducto', choiceId: 'go' }] },
          text: '[PLACEHOLDER] Puente del ducto.',
        },
      ],
      choices: [
        { id: 'fin', label: 'Salir', nextSceneId: 'salida' },
        { id: 'otra', label: 'Otra vez', nextSceneId: 'pasillo' },
      ],
    }),
    scene('celda', '[PLACEHOLDER] Celda.', {
      notice: { text: '[PLACEHOLDER] Aviso de {él|ella|elle}.', buttonLabel: 'Entendido' },
      choices: [{ id: 'salir', label: 'Salir', nextSceneId: 'sala' }],
    }),
    scene('encierro', '', { endingKey: 'preso' }),
    scene('salida', '', { endingKey: 'libre' }),
  ],
  endings: [
    { key: 'preso', kind: 'failed', category: 'captured', title: 'Preso', text: 'Preso' },
    { key: 'libre', kind: 'completed', title: 'Libre', text: 'Libre' },
  ],
});

function play(story: Story, choices: string[]): GameState {
  let state = initialState(story);
  for (const id of choices) {
    const move = applyChoice(story, state, id);
    if (!move.ok) throw new Error(`No se pudo elegir ${id} en ${state.sceneId}: ${move.reason}`);
    state = move.state;
  }
  return state;
}
const sala = (story: Story) => story.scenes.find((s) => s.id === 'sala') as Scene;
const textAt = (story: Story, state: GameState) =>
  toPublicScene(story, story.scenes.find((s) => s.id === state.sceneId) as Scene, state).text;
const codes = (story: Story) => validateStory(story).map((issue) => issue.code);

describe('condiciones: una prueba por tipo', () => {
  const at = (over: Partial<GameState>): GameState => ({ ...stateAt('x'), ...over });

  it('fromScene mira la escena anterior en visited (la propia no cuenta)', () => {
    const state = at({ visited: ['a', 'b', 'x'] });
    expect(matchesCondition({ fromScene: ['b'] }, state)).toBe(true);
    expect(matchesCondition({ fromScene: ['x'] }, state)).toBe(false);
    expect(matchesCondition({ fromScene: ['a'] }, state)).toBe(false);
    expect(matchesCondition({ fromScene: ['b'] }, at({ visited: ['x'] }))).toBe(false);
  });

  it('viaChoice mira la última decisión (escena y decisión)', () => {
    const decisions = [
      { sceneId: 's1', choiceId: 'c1', timedOut: false },
      { sceneId: 's2', choiceId: 'c2', timedOut: true },
    ];
    const state = at({ decisions });
    expect(matchesCondition({ viaChoice: [{ sceneId: 's2', choiceId: 'c2' }] }, state)).toBe(true);
    expect(matchesCondition({ viaChoice: [{ sceneId: 's1', choiceId: 'c1' }] }, state)).toBe(false);
    expect(matchesCondition({ viaChoice: [{ sceneId: 's2', choiceId: 'c1' }] }, state)).toBe(false);
    expect(matchesCondition({ viaChoice: [{ sceneId: 's2', choiceId: 'c2' }] }, at({}))).toBe(
      false,
    );
  });

  it('detections: eq, min y max', () => {
    const two = at({ detections: 2 });
    expect(matchesCondition({ detections: { eq: 2 } }, two)).toBe(true);
    expect(matchesCondition({ detections: { eq: 1 } }, two)).toBe(false);
    expect(matchesCondition({ detections: { min: 2 } }, two)).toBe(true);
    expect(matchesCondition({ detections: { min: 3 } }, two)).toBe(false);
    expect(matchesCondition({ detections: { max: 2 } }, two)).toBe(true);
    expect(matchesCondition({ detections: { max: 1 } }, two)).toBe(false);
    expect(matchesCondition({ detections: { min: 1, max: 2 } }, two)).toBe(true);
  });

  it('jailUsed y hasItem (todos los objetos)', () => {
    expect(matchesCondition({ jailUsed: true }, at({ jailUsed: true }))).toBe(true);
    expect(matchesCondition({ jailUsed: false }, at({ jailUsed: true }))).toBe(false);
    expect(matchesCondition({ hasItem: ['a', 'b'] }, at({ items: ['a', 'b', 'c'] }))).toBe(true);
    expect(matchesCondition({ hasItem: ['a', 'b'] }, at({ items: ['a'] }))).toBe(false);
  });

  it('todos los campos presentes deben cumplirse y una condición vacía no se cumple nunca', () => {
    const state = at({ detections: 1, jailUsed: true });
    expect(matchesCondition({ detections: { eq: 1 }, jailUsed: true }, state)).toBe(true);
    expect(matchesCondition({ detections: { eq: 1 }, jailUsed: false }, state)).toBe(false);
    expect(matchesCondition({}, state)).toBe(false);
  });
});

describe('dropFirstSentence', () => {
  it('quita la primera oración del primer párrafo y conserva el resto', () => {
    expect(dropFirstSentence('Uno. Dos. Tres.')).toBe('Dos. Tres.');
    expect(dropFirstSentence('Uno.\nDos.')).toBe('Dos.');
  });
  it('si el primer párrafo tiene una sola oración, se va el párrafo entero', () => {
    expect(dropFirstSentence('Solo una.\nSegundo párrafo. Más.')).toBe('Segundo párrafo. Más.');
    expect(dropFirstSentence('Solo una.')).toBe('');
  });
  it('no corta en abreviaturas ni a media frase', () => {
    expect(dropFirstSentence('Habló el Dr. Sol con calma. Luego calló.')).toBe('Luego calló.');
  });
});

describe('variantes, prefijos y aviso al servir una escena', () => {
  const story = base();

  it('sin condición que se cumpla sale el texto base', () => {
    // Dos detecciones sin celda usada: ni la variante de una detección ni la de la celda.
    const state = play(story, ['a', 'back', 'a', CAUGHT_CHOICE_ID, 'salir']);
    expect(state.sceneId).toBe('sala');
    expect(state.jailUsed).toBe(true);
    // Esta vez sí es la de la celda (la primera de la lista): ver la prueba siguiente.
    const plain = { ...stateAt('sala'), detections: 3 };
    expect(textAt(story, plain)).toBe('[PLACEHOLDER] Primera oración. Segunda oración. Tercera.');
  });

  it('primera detección: variante de texto propio y prefijo según el origen', () => {
    const viaPasillo = play(story, ['a', 'go']);
    expect(viaPasillo.detections).toBe(1);
    expect(textAt(story, viaPasillo)).toBe(
      '[PLACEHOLDER] Puente del pasillo.\n[PLACEHOLDER] Sala con una detección.',
    );
    const viaDucto = play(story, ['b', 'go']);
    expect(textAt(story, viaDucto)).toBe(
      '[PLACEHOLDER] Puente del ducto.\n[PLACEHOLDER] Sala con una detección.',
    );
  });

  it('ya pasó por la celda: «sin la primera oración» y prefijo de vuelta, antes que la variante de detecciones', () => {
    const back = play(story, ['a', 'back', 'a', CAUGHT_CHOICE_ID, 'salir']);
    // Segunda detección: ya no es la variante de «una detección».
    expect(back.detections).toBe(2);
    expect(textAt(story, back)).toBe(
      '[PLACEHOLDER] Vuelves de la celda.\nSegunda oración. Tercera.',
    );
  });

  it('tiempo agotado: la decisión elegida por el azar cuenta para viaChoice', () => {
    const custom = base();
    sala(custom).prefix = [
      {
        when: { viaChoice: [{ sceneId: 'pasillo', choiceId: 'go' }] },
        text: '[PLACEHOLDER] Por azar.',
      },
    ];
    const at = play(custom, ['a']);
    const move = applyTimeout(custom, at, () => 0); // la primera decisión disponible: «go»
    if (!move.ok) throw new Error('el tiempo agotado debía elegir');
    expect(move.timedOut).toBe(true);
    expect(textAt(custom, move.state)).toContain('[PLACEHOLDER] Por azar.');
  });

  it('el género se resuelve antes de unir: el recorte de la primera oración corta el texto que se lee', () => {
    const custom = base();
    sala(custom).text =
      '[PLACEHOLDER] {Viajero llegó.|Viajera llegó.|Alguien llegó.} Después, todo siguió.';
    sala(custom).variants = [{ when: { jailUsed: true }, dropFirstSentence: true }];
    const state: GameState = { ...stateAt('sala'), jailUsed: true, gender: 'viajera' };
    expect(textAt(custom, state)).toBe('Después, todo siguió.');
  });

  it('el aviso sale cada vez que se entra, con el género resuelto, y la vista no revela destinos', () => {
    const jail = play(story, ['a', 'back', 'a', CAUGHT_CHOICE_ID]);
    const first = toPublicScene(story, story.scenes.find((s) => s.id === 'celda') as Scene, jail);
    const again = toPublicScene(story, story.scenes.find((s) => s.id === 'celda') as Scene, jail);
    expect(first.notice).toEqual({
      text: '[PLACEHOLDER] Aviso de elle.',
      buttonLabel: 'Entendido',
    });
    expect(again.notice).toEqual(first.notice);
    expect(JSON.stringify(first)).not.toMatch(/nextSceneId|variants|prefix|when/);
    expect(toPublicScene(story, sala(story)).notice).toBeUndefined();
  });
});

describe('validación de variantes, prefijos y aviso', () => {
  it('la historia de prueba es válida y todas sus variantes se pueden mostrar', () => {
    expect(validateStory(base())).toEqual([]);
  });

  it('una historia sin variantes, prefijos ni aviso sigue siendo válida', () => {
    const plain = base();
    for (const s of plain.scenes) {
      delete s.variants;
      delete s.prefix;
      delete s.notice;
    }
    expect(validateStory(plain)).toEqual([]);
  });

  it('rechaza condiciones que nombran escenas, decisiones u objetos que no existen', () => {
    const a = base();
    sala(a).prefix = [{ when: { fromScene: ['fantasma'] }, text: '[PLACEHOLDER] x' }];
    expect(codes(a)).toContain('BAD_VARIANT');
    const b = base();
    sala(b).prefix = [
      { when: { viaChoice: [{ sceneId: 'pasillo', choiceId: 'nada' }] }, text: '[PLACEHOLDER] x' },
    ];
    expect(codes(b)).toContain('BAD_VARIANT');
    const c = base();
    sala(c).variants = [{ when: { hasItem: ['inexistente'] }, text: '[PLACEHOLDER] x' }];
    expect(codes(c)).toContain('BAD_VARIANT');
  });

  it('rechaza condiciones vacías, rangos imposibles y campos desconocidos', () => {
    const a = base();
    sala(a).variants = [{ when: {}, text: '[PLACEHOLDER] x' }];
    expect(codes(a)).toContain('BAD_VARIANT');
    const b = base();
    sala(b).variants = [{ when: { detections: { min: 3, max: 1 } }, text: '[PLACEHOLDER] x' }];
    expect(codes(b)).toContain('BAD_VARIANT');
    const c = base();
    sala(c).variants = [{ when: { raro: 1 } as never, text: '[PLACEHOLDER] x' }];
    expect(codes(c)).toContain('BAD_VARIANT');
  });

  it('una variante lleva su texto o «sin la primera oración», y este no puede dejar la escena sin texto', () => {
    const both = base();
    sala(both).variants = [
      { when: { jailUsed: true }, text: '[PLACEHOLDER] x', dropFirstSentence: true } as never,
    ];
    expect(codes(both)).toContain('BAD_VARIANT');
    const empty = base();
    sala(empty).variants = [{ when: { jailUsed: true }, text: '   ' }];
    expect(codes(empty)).toContain('BAD_VARIANT');
    const short = base();
    sala(short).text = '[PLACEHOLDER] Una sola oración.';
    expect(codes(short)).toContain('BAD_VARIANT');
  });

  it('un prefijo cuyo orden es imposible (la escena de origen no lleva aquí) se reporta', () => {
    const custom = base();
    sala(custom).prefix = [{ when: { fromScene: ['ducto', 'inicio'] }, text: '[PLACEHOLDER] x' }];
    // «ducto» sí lleva a la sala; «inicio» no, pero basta con que se muestre alguna vez.
    expect(codes(custom)).not.toContain('VARIANT_NEVER_USED');
    const never = base();
    sala(never).prefix = [{ when: { fromScene: ['inicio'] }, text: '[PLACEHOLDER] x' }];
    expect(codes(never)).toContain('VARIANT_NEVER_USED');
    const wrongChoice = base();
    sala(wrongChoice).prefix = [
      {
        when: { fromScene: ['pasillo'], viaChoice: [{ sceneId: 'ducto', choiceId: 'go' }] },
        text: '[PLACEHOLDER] x',
      },
    ];
    expect(codes(wrongChoice)).toContain('VARIANT_NEVER_USED');
  });

  it('una variante tapada siempre por otra anterior, o con detecciones que nunca se dan, se reporta', () => {
    const shadowed = base();
    sala(shadowed).variants = [
      { when: { detections: { min: 0 } }, text: '[PLACEHOLDER] siempre' },
      { when: { jailUsed: true }, text: '[PLACEHOLDER] tapada' },
    ];
    expect(codes(shadowed)).toContain('VARIANT_NEVER_USED');
    const impossible = base();
    sala(impossible).variants = [
      { when: { detections: { eq: 0 } }, text: '[PLACEHOLDER] en la sala nunca hay 0' },
    ];
    expect(codes(impossible)).toContain('VARIANT_NEVER_USED');
  });

  it('el aviso exige texto y botón, y las variantes de género deben tener tres alternativas', () => {
    const a = base();
    (a.scenes.find((s) => s.id === 'celda') as Scene).notice = {
      text: '[PLACEHOLDER] x',
      buttonLabel: '',
    };
    expect(codes(a)).toContain('BAD_NOTICE');
    const b = base();
    sala(b).prefix = [{ when: { fromScene: ['pasillo'] }, text: '[PLACEHOLDER] {uno|dos}' }];
    expect(codes(b)).toContain('BAD_GENDER_VARIANT');
  });
});

describe('validación del punto de control', () => {
  it('acepta la marca en una escena normal y no cambia lo que ve el jugador', () => {
    const story = base();
    (story.scenes.find((s) => s.id === 'pasillo') as Scene).checkpoint = true;
    expect(validateStory(story)).toEqual([]);
    const view = toPublicScene(story, story.scenes.find((s) => s.id === 'pasillo') as Scene);
    expect(JSON.stringify(view)).not.toContain('checkpoint');
  });

  it('rechaza una marca distinta de «true» o puesta en una escena final', () => {
    const wrong = base();
    (wrong.scenes.find((s) => s.id === 'pasillo') as Scene).checkpoint = false as never;
    expect(codes(wrong)).toContain('BAD_CHECKPOINT');
    const ending = base();
    (ending.scenes.find((s) => s.id === 'salida') as Scene).checkpoint = true;
    expect(codes(ending)).toContain('BAD_CHECKPOINT');
  });
});

describe('decisión por tiempo agotado', () => {
  const timed = (rest: Partial<Scene> = {}): Story => {
    const story = base();
    Object.assign(sala(story), {
      timerSeconds: 5,
      choices: [
        { id: 'a', label: '[PLACEHOLDER] A', nextSceneId: 'salida' },
        { id: 'b', label: '[PLACEHOLDER] B', nextSceneId: 'salida' },
      ],
      ...rest,
    });
    return story;
  };
  const picked = (story: Story, roll: number) => {
    const result = applyTimeout(story, { ...stateAt('sala') }, () => roll);
    return result.ok ? { choiceId: result.choiceId, timedOut: result.timedOut } : result.reason;
  };

  it('sin indicar ninguna, elige el azar', () => {
    expect(picked(timed(), 0)).toEqual({ choiceId: 'a', timedOut: true });
    expect(picked(timed(), 0.99)).toEqual({ choiceId: 'b', timedOut: true });
  });

  it('con `onTimeout`, siempre toma esa', () => {
    expect(picked(timed({ onTimeout: 'b' }), 0)).toEqual({ choiceId: 'b', timedOut: true });
  });

  it('si la indicada está bloqueada, vuelve al azar entre las disponibles', () => {
    const story = timed({ onTimeout: 'b' });
    sala(story).choices[1]!.requires = { items: ['llave'] };
    expect(picked(story, 0.99)).toEqual({ choiceId: 'a', timedOut: true });
  });

  it('no llega al jugador y el validador la comprueba', () => {
    const story = timed({ onTimeout: 'b' });
    expect(JSON.stringify(toPublicScene(story, sala(story), stateAt('sala')))).not.toContain(
      'onTimeout',
    );
    expect(codes(timed({ onTimeout: 'no-existe' }))).toContain('BAD_TIMEOUT');
    expect(codes(timed({ onTimeout: 'a', timerSeconds: undefined }))).toContain('BAD_TIMEOUT');
  });
});
