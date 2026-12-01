import { describe, expect, it } from 'vitest';
import {
  applyChoice,
  applyTimeout,
  availableChoices,
  assertValidStory,
  CAUGHT_CHOICE_ID,
  ejemploEstadoStory as story,
  exploreStates,
  genderVariantErrors,
  initialState,
  libro1Story,
  longestGenderText,
  resolveGenderText,
  startScene,
  toPublicScene,
  validateStory,
  type GameState,
  type Story,
} from './index.js';

/** Juega una lista de decisiones desde el inicio y devuelve el estado final (falla si alguna no se puede tomar). */
function play(
  choices: string[],
  profile = { gender: 'neutro' as const, orbColor: 'azul' },
): GameState {
  let state = initialState(story, profile);
  for (const id of choices) {
    const move = applyChoice(story, state, id);
    if (!move.ok) throw new Error(`No se pudo elegir ${id} en ${state.sceneId}: ${move.reason}`);
    state = move.state;
  }
  return state;
}

const codes = (s: Story) => validateStory(s).map((issue) => issue.code);
const clone = (): Story => structuredClone(story);

describe('variantes de género {masculino|femenino|neutro}', () => {
  it('elige la alternativa del género, deja intactos los corchetes y el resto del texto', () => {
    const text =
      'Eres {un viajero|una viajera|alguien} [PLACEHOLDER] y estás {listo|lista|con ganas}.';
    expect(resolveGenderText(text, 'viajero')).toBe('Eres un viajero [PLACEHOLDER] y estás listo.');
    expect(resolveGenderText(text, 'viajera')).toBe(
      'Eres una viajera [PLACEHOLDER] y estás lista.',
    );
    expect(resolveGenderText(text, 'neutro')).toBe('Eres alguien [PLACEHOLDER] y estás con ganas.');
    expect(resolveGenderText('sin variantes', 'viajera')).toBe('sin variantes');
  });

  it('acepta una alternativa vacía y detecta los grupos que no tienen tres alternativas', () => {
    expect(resolveGenderText('cansad{o|a|}', 'neutro')).toBe('cansad');
    expect(genderVariantErrors('ok {a|b|c} mal {a|b} peor {a|b|c|d} sin [barra]')).toEqual([
      '{a|b}',
      '{a|b|c|d}',
    ]);
    // Un grupo mal formado no se toca al resolver (la validación lo reporta).
    expect(resolveGenderText('{a|b}', 'viajero')).toBe('{a|b}');
  });

  it('el peor caso entre variantes es la más larga', () => {
    expect(longestGenderText('x {a|bbbb|cc}')).toBe('x bbbb');
  });

  it('la validación rechaza una variante mal formada en texto, decisiones, avisos y finales', () => {
    const bad = clone();
    const [inicio, pasillo, sala] = bad.scenes;
    if (!inicio || !pasillo || !sala) throw new Error('historia de ejemplo incompleta');
    inicio.text += ' {a|b}';
    inicio.choices[0]!.label = '{x|y}';
    sala.choices[0]!.lockedHint = '{x|y|z|w}';
    bad.endings[0]!.text = '{solo|dos}';
    expect(validateStory(bad).filter((i) => i.code === 'BAD_GENDER_VARIANT')).toHaveLength(4);
  });
});

describe('estado de la partida', () => {
  it('empieza con el perfil, en la escena inicial y con sus efectos ya aplicados', () => {
    const state = initialState(story, { gender: 'viajera', orbColor: 'verde' });
    expect(state).toMatchObject({
      sceneId: 'inicio',
      detections: 0,
      items: [],
      jailUsed: false,
      gender: 'viajera',
      orbColor: 'verde',
      visited: ['inicio'],
    });
  });

  it('un objeto se obtiene al entrar, no se duplica y queda en el historial', () => {
    const state = play(['sala', 'pasillo', 'volver', 'pasillo']);
    expect(state.items).toEqual(['tarjeta']);
    expect(state.visited).toEqual(['inicio', 'sala', 'pasillo', 'sala', 'pasillo']);
    expect(state.decisions.map((d) => d.choiceId)).toEqual([
      'sala',
      'pasillo',
      'volver',
      'pasillo',
    ]);
    expect(state.met).toEqual([]);
    expect(play(['pasillo', 'seguir']).met).toEqual(['doctora']);
  });

  it('el motor no modifica el estado que recibe', () => {
    const before = initialState(story);
    const snapshot = JSON.stringify(before);
    applyChoice(story, before, 'sala');
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});

describe('decisiones bloqueadas', () => {
  it('se rechazan con LOCKED hasta cumplir el requisito (objeto y cero detecciones)', () => {
    const early = play(['pasillo', 'volver']); // con tarjeta pero ya con 1 detección
    expect(early.items).toContain('tarjeta');
    expect(applyChoice(story, early, 'puerta')).toEqual({ ok: false, reason: 'LOCKED' });

    // La puerta exige además cero detecciones: sin tarjeta y sin detecciones tampoco se abre.
    const sala = clone();
    sala.scenes[0]!.effects = undefined;
    const noItem = play(['sala']);
    expect(availableChoices(story, noItem, story.scenes[2]!).map((c) => c.id)).toEqual([
      'puerta',
      'pasillo',
    ]);
    const open = applyChoice(story, noItem, 'puerta');
    expect(open.ok && open.ending?.key).toBe('escape-ejemplo');
  });

  it('una decisión que no existe no es lo mismo que una bloqueada', () => {
    expect(applyChoice(story, initialState(story), 'no-existe')).toEqual({
      ok: false,
      reason: 'UNKNOWN_CHOICE',
    });
  });

  it('el aviso por defecto nombra el objeto que falta; el de la historia manda si existe', () => {
    const state = play(['pasillo', 'seguir']); // sin tarjeta
    const archivo = story.scenes.find((s) => s.id === 'archivo')!;
    const pub = toPublicScene(story, archivo, state);
    const lateral = pub.choices.find((c) => c.id === 'lateral');
    expect(lateral).toMatchObject({ locked: true, lockedHint: 'Necesitas: la tarjeta' });
    const sala = toPublicScene(
      story,
      story.scenes.find((s) => s.id === 'sala')!,
      play(['pasillo', 'volver']),
    );
    expect(sala.choices.find((c) => c.id === 'puerta')?.lockedHint).toBe(
      '[PLACEHOLDER] Necesitas la tarjeta y que nadie te haya detectado',
    );
  });
});

describe('detecciones y celda', () => {
  it('la 1.ª detección es solo un aviso: la escena conserva sus decisiones', () => {
    const state = play(['pasillo']);
    expect(state.detections).toBe(1);
    const scene = story.scenes.find((s) => s.id === 'pasillo')!;
    expect(availableChoices(story, state, scene).map((c) => c.id)).toEqual(['seguir', 'volver']);
  });

  it('la 2.ª detección deja una sola salida, que va a la celda', () => {
    const state = play(['pasillo', 'volver', 'pasillo']);
    expect(state.detections).toBe(2);
    const scene = story.scenes.find((s) => s.id === 'pasillo')!;
    expect(availableChoices(story, state, scene).map((c) => c.id)).toEqual([CAUGHT_CHOICE_ID]);
    // Las decisiones de siempre ya no se pueden tomar (tampoco se revelan).
    expect(applyChoice(story, state, 'seguir')).toEqual({ ok: false, reason: 'UNKNOWN_CHOICE' });
    const move = applyChoice(story, state, CAUGHT_CHOICE_ID);
    expect(move.ok && move.scene.id).toBe('celda');
  });

  it('de la celda: salir marca «ya estuvo» sin reiniciar el contador; la otra vía pierde', () => {
    const inJail = play(['pasillo', 'volver', 'pasillo', CAUGHT_CHOICE_ID]);
    expect(inJail.sceneId).toBe('celda');
    const out = applyChoice(story, inJail, 'esperar');
    expect(out.ok && out.state).toMatchObject({ sceneId: 'sotano', detections: 2, jailUsed: true });
    const forced = applyChoice(story, inJail, 'forzar');
    expect(forced.ok && forced.scene.id).toBe('forcejeo');
    const lose = forced.ok ? applyChoice(story, forced.state, 'continuar') : forced;
    expect(lose.ok && lose.ending?.key).toBe('muerte-ejemplo');
  });

  it('después de la celda, UNA detección más es el encierro definitivo (final «captured»)', () => {
    const afterJail = play(['pasillo', 'volver', 'pasillo', CAUGHT_CHOICE_ID, 'esperar', 'subir']);
    expect(afterJail).toMatchObject({ sceneId: 'azotea', detections: 3, jailUsed: true });
    const scene = story.scenes.find((s) => s.id === 'azotea')!;
    expect(availableChoices(story, afterJail, scene).map((c) => c.id)).toEqual([CAUGHT_CHOICE_ID]);
    const end = applyChoice(story, afterJail, CAUGHT_CHOICE_ID);
    expect(end.ok && end.ending).toMatchObject({ key: 'encierro-ejemplo', category: 'captured' });
    expect(end.ok && end.ending?.kind).toBe('failed');
  });

  it('sin la regla de la historia (Nivel A), una escena de detección no cambia nada', () => {
    const plain = clone();
    delete plain.detection;
    expect(codes(plain)).toContain('MISSING_JAIL');
  });
});

describe('tiempo agotado', () => {
  const scene = story.scenes.find((s) => s.id === 'inicio')!;

  it('elige al azar entre las decisiones disponibles (rng inyectado) y lo registra', () => {
    const state = initialState(story);
    const ids = availableChoices(story, state, scene).map((c) => c.id);
    expect(ids).toEqual(['pasillo', 'sala', 'frasco']);
    for (const [rng, expected] of [
      [0, 'pasillo'],
      [0.34, 'sala'],
      [0.99, 'frasco'],
    ] as const) {
      const move = applyTimeout(story, state, () => rng);
      expect(move.ok && move.choiceId).toBe(expected);
      expect(move.ok && move.timedOut).toBe(true);
      expect(move.ok && move.state.decisions.at(-1)).toEqual({
        sceneId: 'inicio',
        choiceId: expected,
        timedOut: true,
      });
    }
  });

  it('nunca elige una decisión bloqueada', () => {
    const state = play(['sala']);
    const sala = story.scenes.find((s) => s.id === 'sala')!;
    const picks = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      const move = applyTimeout(story, { ...state, items: [] }, () => i / 20);
      if (move.ok) picks.add(move.choiceId);
    }
    expect(availableChoices(story, { ...state, items: [] }, sala).map((c) => c.id)).toEqual([
      'pasillo',
    ]);
    expect([...picks]).toEqual(['pasillo']);
  });

  it('en una escena con la regla de la celda solo puede salir la celda', () => {
    const caught = play(['pasillo', 'volver', 'pasillo']);
    const move = applyTimeout(story, caught, () => 0.5);
    expect(move.ok && move.scene.id).toBe('celda');
  });

  it('rechaza una escena final o una escena desconocida', () => {
    const done = play(['frasco']);
    expect(applyTimeout(story, done, () => 0)).toEqual({ ok: false, reason: 'ALREADY_ENDED' });
    expect(applyTimeout(story, { ...done, sceneId: 'nope' }, () => 0)).toEqual({
      ok: false,
      reason: 'UNKNOWN_SCENE',
    });
  });
});

describe('vista pública', () => {
  const leaks = [
    'nextSceneId',
    'requires',
    'effects',
    'grantItem',
    'detection',
    'maxDetections',
    'jail',
  ];

  it('no filtra destinos, requisitos ni efectos en ninguna escena ni estado probado', () => {
    const states = [
      play([]),
      play(['pasillo']),
      play(['pasillo', 'volver', 'pasillo']),
      play(['pasillo', 'volver', 'pasillo', CAUGHT_CHOICE_ID]),
      play(['pasillo', 'seguir']),
      play(['sala']),
    ];
    for (const state of states) {
      for (const scene of story.scenes) {
        const json = JSON.stringify(toPublicScene(story, scene, { ...state, sceneId: scene.id }));
        for (const word of leaks) expect(json).not.toContain(word);
        // Cada decisión pública solo trae estas claves (sin destino, requisito ni efecto).
        for (const choice of JSON.parse(json).choices as object[]) {
          for (const key of Object.keys(choice)) {
            expect(['id', 'label', 'hotspot', 'locked', 'lockedHint', 'auto']).toContain(key);
          }
        }
      }
    }
  });

  it('una decisión bloqueada solo trae locked y su aviso', () => {
    const state = play(['pasillo', 'seguir']);
    const pub = toPublicScene(
      story,
      story.scenes.find((s) => s.id === 'archivo')!,
      state,
    );
    const lateral = pub.choices.find((c) => c.id === 'lateral');
    expect(Object.keys(lateral ?? {}).sort()).toEqual(['id', 'label', 'locked', 'lockedHint']);
    const free = pub.choices.find((c) => c.id === 'regresar');
    expect(Object.keys(free ?? {}).sort()).toEqual(['id', 'label']);
  });

  it('resuelve el género en escena, decisiones, avisos y finales', () => {
    const inicio = toPublicScene(
      story,
      startScene(story),
      initialState(story, { gender: 'viajera', orbColor: '' }),
    );
    expect(inicio.text).toContain('una viajera');
    const celda = toPublicScene(
      story,
      story.scenes.find((s) => s.id === 'celda')!,
      { ...initialState(story, { gender: 'viajero', orbColor: '' }), sceneId: 'celda' },
    );
    expect(celda.text).toContain('encerrado');
    const final = toPublicScene(
      story,
      story.scenes.find((s) => s.id === 'salida')!,
      { ...initialState(story, { gender: 'neutro', orbColor: '' }), sceneId: 'salida' },
    );
    expect(final.ending).toMatchObject({ category: 'escape', kind: 'completed' });
    expect(final.ending?.title).toContain('Lograste salir');
    expect(JSON.stringify(inicio)).not.toMatch(/\[[^\]]*\|/);
  });

  it('el temporizador sale en la escena y no en los finales', () => {
    expect(toPublicScene(story, startScene(story), initialState(story)).timerSeconds).toBe(10);
    const end = toPublicScene(
      story,
      story.scenes.find((s) => s.id === 'salida')!,
    );
    expect(end.timerSeconds).toBeUndefined();
  });
});

describe('validación de la historia con estado', () => {
  it('la historia de ejemplo y la del Nivel A son válidas', () => {
    expect(validateStory(story)).toEqual([]);
    expect(() => assertValidStory(story)).not.toThrow();
    expect(() => assertValidStory(libro1Story)).not.toThrow();
  });

  it('explora estados abstractos (no caminos): pocos estados y los tres finales alcanzables', () => {
    const explored = exploreStates(story);
    expect(explored.states).toBeLessThan(200);
    expect([...explored.endings].sort()).toEqual([
      'encierro-ejemplo',
      'escape-ejemplo',
      'muerte-ejemplo',
    ]);
    expect(explored.trapped.size).toBe(0);
  });

  it('detecta un objeto exigido que ninguna escena otorga y una decisión que nunca se cumple', () => {
    const bad = clone();
    bad.scenes.find((s) => s.id === 'sala')!.effects = undefined; // la tarjeta ya no se obtiene en ningún lado
    expect(codes(bad)).toEqual(
      expect.arrayContaining(['MISSING_ITEM_SOURCE', 'REQUIREMENT_NEVER_MET']),
    );
    const never = clone();
    never.scenes.find((s) => s.id === 'archivo')!.choices[1]!.requires = { maxDetections: 0 };
    expect(codes(never)).toContain('REQUIREMENT_NEVER_MET'); // en el archivo siempre hay al menos 1 detección
  });

  it('detecta la falta de celda y una celda mal definida', () => {
    const noJail = clone();
    noJail.detection!.jailSceneId = 'nada';
    expect(codes(noJail)).toContain('MISSING_JAIL');
    const noExit = clone();
    noExit.detection!.jailExitChoiceIds = ['otra'];
    expect(codes(noExit)).toContain('BAD_JAIL');
    const wrongLock = clone();
    wrongLock.detection!.lockedSceneId = 'muerte';
    expect(codes(wrongLock)).toContain('BAD_JAIL');
  });

  it('detecta un callejón: un estado alcanzable donde todas las decisiones están bloqueadas', () => {
    const trap = clone();
    // En la azotea de antes de la celda no hay trampa; en la celda solo queda una salida que exige un objeto imposible.
    trap.scenes.find((s) => s.id === 'celda')!.choices = [
      {
        id: 'esperar',
        label: 'x',
        nextSceneId: 'sotano',
        requires: { items: ['mapa'], maxDetections: 0 },
      },
    ];
    const found = validateStory(trap);
    expect(found.map((i) => i.code)).toContain('TRAPPED');
    expect(found.find((i) => i.code === 'TRAPPED')?.sceneId).toBe('celda');
  });

  it('detecta escenas inalcanzables, finales nunca alcanzados y partidas que no pueden terminar', () => {
    const orphan = clone();
    orphan.scenes.push({
      id: 'huerfana',
      background: { type: 'color', color: '#000' },
      layers: [],
      text: 'x',
      choices: [{ id: 'a', label: 'a', nextSceneId: 'salida' }],
    });
    expect(codes(orphan)).toContain('UNREACHABLE');
    const noEscape = clone();
    noEscape.scenes.find((s) => s.id === 'sala')!.choices[0]!.requires = { maxDetections: -1 };
    noEscape.scenes.find((s) => s.id === 'archivo')!.choices[1]!.nextSceneId = 'muerte';
    noEscape.scenes.find((s) => s.id === 'sotano')!.choices[1]!.nextSceneId = 'muerte';
    expect(codes(noEscape)).toEqual(
      expect.arrayContaining(['NO_COMPLETED_ENDING', 'ENDING_NEVER_REACHED']),
    );
    const loop = clone();
    loop.scenes.find((s) => s.id === 'azotea')!.effects = undefined;
    const sotano = loop.scenes.find((s) => s.id === 'sotano')!;
    sotano.choices = [{ id: 'bucle', label: 'b', nextSceneId: 'sotano' }];
    expect(codes(loop)).toContain('UNWINNABLE');
  });

  it('valida temporizadores y la coherencia de las categorías de los finales', () => {
    const timers = clone();
    timers.scenes[0]!.timerSeconds = 0;
    timers.scenes.find((s) => s.id === 'salida')!.timerSeconds = 5;
    expect(validateStory(timers).filter((i) => i.code === 'BAD_TIMER')).toHaveLength(2);
    const cat = clone();
    cat.endings[0]!.category = 'death';
    expect(codes(cat)).toContain('BAD_ENDING_CATEGORY');
  });
});
