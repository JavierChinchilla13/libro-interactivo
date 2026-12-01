import { describe, expect, it } from 'vitest';
import {
  applyChoice,
  applyTimeout,
  CAUGHT_CHOICE_ID,
  ejemploEstadoStory as story,
  exploreStates,
  genderVariantErrors,
  initialState,
  isTimedScene,
  resolveGenderText,
  toPublicScene,
  validateStory,
  type GameState,
  type Story,
} from './index.js';

/** Reglas que pide la historia de la autora (26-nov-2026). Todo con la historia de EJEMPLO. */
const clone = (): Story => structuredClone(story);
const sceneOf = (s: Story, id: string) => {
  const found = s.scenes.find((scene) => scene.id === id);
  if (!found) throw new Error(`falta la escena ${id}`);
  return found;
};
function play(choices: string[], on: Story = story): GameState {
  let state = initialState(on);
  for (const id of choices) {
    const move = applyChoice(on, state, id);
    if (!move.ok) throw new Error(`No se pudo elegir ${id} en ${state.sceneId}: ${move.reason}`);
    state = move.state;
  }
  return state;
}
const TO_JAIL = ['pasillo', 'volver', 'pasillo', CAUGHT_CHOICE_ID];
const codes = (s: Story) => validateStory(s).map((issue) => issue.code);

describe('las detecciones nunca se reinician', () => {
  it('al salir de la celda el contador se conserva y queda marcado «ya estuvo»', () => {
    const out = play([...TO_JAIL, 'esperar']);
    expect(out).toMatchObject({ sceneId: 'sotano', detections: 2, jailUsed: true });
  });

  it('tras la celda una decisión con maxDetections 0 sigue bloqueada', () => {
    const on = clone();
    sceneOf(on, 'sotano').choices.push({
      id: 'sigilo',
      label: '[PLACEHOLDER] Pasar sin ser visto',
      nextSceneId: 'salida',
      requires: { maxDetections: 0 },
    });
    const state = play([...TO_JAIL, 'esperar'], on);
    expect(applyChoice(on, state, 'sigilo')).toEqual({ ok: false, reason: 'LOCKED' });
    const shown = toPublicScene(on, sceneOf(on, 'sotano'), state);
    expect(shown.choices.find((c) => c.id === 'sigilo')?.locked).toBe(true);
    // Y el validador sabe que nunca se puede cumplir.
    expect(codes(on)).toContain('REQUIREMENT_NEVER_MET');
  });

  it('tras la celda, la siguiente detección lleva al encierro definitivo y el total se conserva', () => {
    const state = play([...TO_JAIL, 'esperar', 'subir']);
    expect(state.detections).toBe(3);
    const end = applyChoice(story, state, CAUGHT_CHOICE_ID);
    expect(end.ok && end.ending?.key).toBe('encierro-ejemplo');
    expect(end.ok && end.state.detections).toBe(3);
  });

  it('la exploración termina aunque el contador no se reinicie, y respeta umbrales y requisitos altos', () => {
    const on = clone();
    sceneOf(on, 'sala').choices.push({
      id: 'cuidado',
      label: '[PLACEHOLDER] Con cuidado',
      nextSceneId: 'archivo',
      requires: { maxDetections: 1 },
    });
    expect(validateStory(on)).toEqual([]);
    expect(exploreStates(on).states).toBeLessThan(400);
  });
});

describe('género con llaves {masculino|femenino|neutro}', () => {
  it('elige la alternativa y no toca los corchetes', () => {
    const text = '[PLACEHOLDER] Estás {listo|lista|a punto}, {Huésped|Huéspeda|Huésped}.';
    expect(resolveGenderText(text, 'viajero')).toBe('[PLACEHOLDER] Estás listo, Huésped.');
    expect(resolveGenderText(text, 'viajera')).toBe('[PLACEHOLDER] Estás lista, Huéspeda.');
    expect(resolveGenderText(text, 'neutro')).toBe('[PLACEHOLDER] Estás a punto, Huésped.');
    expect(resolveGenderText('[a|b|c]', 'viajera')).toBe('[a|b|c]');
  });

  it('reporta grupos que no son de tres y llaves sueltas', () => {
    expect(genderVariantErrors('{a|b} ok {a|b|c} {x|y|z|w}')).toEqual(['{a|b}', '{x|y|z|w}']);
    expect(genderVariantErrors('abre {a|b|c y no cierra')).toHaveLength(1);
    expect(genderVariantErrors('sobra } aquí')).toHaveLength(1);
    expect(genderVariantErrors('[PLACEHOLDER] sin variantes')).toEqual([]);
  });

  it('el ejemplo usa llaves y no deja ninguna sin resolver', () => {
    for (const scene of story.scenes) {
      const shown = toPublicScene(story, scene, initialState(story));
      expect(JSON.stringify(shown)).not.toMatch(/\{[^"{}]*\|/);
    }
    expect(JSON.stringify(story)).toMatch(/\{[^{}]*\|[^{}]*\|[^{}]*\}/);
  });
});

describe('escenas de solo narración: «Continuar» automático', () => {
  const narration = () => story.scenes.find((s) => s.choices.length === 1 && s.choices[0]!.auto)!;

  it('el ejemplo tiene una, marcada como automática en la vista pública', () => {
    expect(narration().id).toBe('forcejeo');
    const shown = toPublicScene(story, narration(), play([...TO_JAIL, 'forzar']));
    expect(shown.choices).toEqual([{ id: 'continuar', label: expect.any(String), auto: true }]);
    expect(shown.timerSeconds).toBeUndefined();
  });

  it('no cuenta como decisión tomada: el historial la marca', () => {
    const state = play([...TO_JAIL, 'forzar', 'continuar']);
    expect(state.decisions.at(-1)).toMatchObject({ choiceId: 'continuar', auto: true });
    expect(state.decisions.filter((d) => !d.auto).map((d) => d.choiceId)).toEqual([
      'pasillo',
      'volver',
      'pasillo',
      'forzar',
    ]);
  });

  it('la salida de captura también es automática', () => {
    const state = play(['pasillo', 'volver', 'pasillo']);
    const shown = toPublicScene(story, sceneOf(story, 'pasillo'), state);
    expect(shown.choices).toEqual([expect.objectContaining({ id: CAUGHT_CHOICE_ID, auto: true })]);
  });

  it('en una escena de detección la captura reemplaza al «Continuar»', () => {
    const on = clone();
    const roof = sceneOf(on, 'azotea');
    roof.choices = [{ id: 'continuar', label: 'x', nextSceneId: 'salida', auto: true }];
    const state = play([...TO_JAIL, 'esperar', 'subir'], on);
    expect(toPublicScene(on, roof, state).choices.map((c) => c.id)).toEqual([CAUGHT_CHOICE_ID]);
  });

  it('el validador exige que sea la única, sin requisito ni temporizador', () => {
    const two = clone();
    sceneOf(two, 'forcejeo').choices.push({ id: 'otra', label: 'o', nextSceneId: 'salida' });
    expect(codes(two)).toContain('BAD_AUTO');
    const required = clone();
    sceneOf(required, 'forcejeo').choices[0]!.requires = { items: ['mapa'] };
    expect(codes(required)).toContain('BAD_AUTO');
    const timed = clone();
    sceneOf(timed, 'forcejeo').timerSeconds = 5;
    expect(codes(timed)).toContain('BAD_AUTO');
  });
});

describe('orden de las opciones', () => {
  const inicio = sceneOf(story, 'inicio');

  it('la vista pública respeta el orden que da el servidor, sin perder ninguna', () => {
    const shown = toPublicScene(story, inicio, initialState(story), {
      choiceOrder: ['frasco', 'pasillo', 'sala'],
    });
    expect(shown.choices.map((c) => c.id)).toEqual(['frasco', 'pasillo', 'sala']);
    const partial = toPublicScene(story, inicio, initialState(story), {
      choiceOrder: ['sala', 'no-existe'],
    });
    expect(partial.choices.map((c) => c.id)).toEqual(['sala', 'pasillo', 'frasco']);
  });

  it('el orden no cambia a quién elige el azar al agotarse el tiempo', () => {
    const move = applyTimeout(story, initialState(story), () => 0);
    expect(move.ok && move.choiceId).toBe('pasillo');
  });
});

describe('finales compartidos y personaje herido', () => {
  it('varias escenas pueden compartir un final y se cuenta una sola vez', () => {
    const shared = story.scenes.filter((s) => s.endingKey === 'muerte-ejemplo');
    expect(shared.length).toBeGreaterThan(1);
    expect(validateStory(story)).toEqual([]);
    expect([...exploreStates(story).endings].filter((k) => k === 'muerte-ejemplo')).toHaveLength(1);
  });

  it('el efecto «herido» queda marcado para siempre en la partida', () => {
    expect(initialState(story).wounded).toBe(false);
    const hurt = play([...TO_JAIL, 'forzar']);
    expect(hurt.wounded).toBe(true);
    const after = applyChoice(story, hurt, 'continuar');
    expect(after.ok && after.state.wounded).toBe(true);
    // Nunca sale al cliente.
    expect(JSON.stringify(toPublicScene(story, sceneOf(story, 'forcejeo'), hurt))).not.toContain(
      'wound',
    );
  });
});

describe('la salida de captura no lleva temporizador', () => {
  it('una escena de detección con reloj lo pierde cuando solo queda «Continuar»', () => {
    const pasillo = sceneOf(story, 'pasillo');
    expect(pasillo.timerSeconds).toBe(5);
    expect(toPublicScene(story, pasillo, play(['pasillo'])).timerSeconds).toBe(5);
    const caught = play(['pasillo', 'volver', 'pasillo']);
    expect(isTimedScene(story, pasillo, caught)).toBe(false);
    expect(toPublicScene(story, pasillo, caught).timerSeconds).toBeUndefined();
  });

  it('el validador revisa las variantes de la etiqueta de captura y de los nombres de objeto', () => {
    const on = clone();
    on.detection!.caughtLabel = '{a|b}';
    on.items![0]!.name = '{x|y}';
    expect(validateStory(on).filter((i) => i.code === 'BAD_GENDER_VARIANT')).toHaveLength(2);
  });
});
