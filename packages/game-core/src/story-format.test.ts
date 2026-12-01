import { describe, expect, it } from 'vitest';
import {
  ejemploEstadoStory as story,
  initialState,
  PROFILE_IDS,
  profileOf,
  soundSequenceMs,
  toPublicScene,
  validateStory,
  type GameState,
  type Story,
} from './index.js';

/** Formato ampliado de la historia: bienvenida, pregunta de modo, perfiles, resultado, sonidos y ambientes. */
const clone = (): Story => structuredClone(story);
const codes = (s: Story) => validateStory(s).map((issue) => issue.code);
const state = (over: Partial<GameState>): GameState => ({
  sceneId: 'salida',
  detections: 0,
  items: [],
  jailUsed: false,
  wounded: false,
  gender: 'neutro',
  orbColor: 'azul',
  met: [],
  visited: [],
  decisions: [],
  ...over,
});

describe('formato ampliado de la historia', () => {
  it('la historia de ejemplo trae bienvenida, pregunta de modo, los cinco perfiles y un resultado por final', () => {
    expect(story.welcome).toContain('[PLACEHOLDER]');
    expect(story.modeQuestion?.options.map((o) => o.gender)).toEqual([
      'viajero',
      'viajera',
      'neutro',
    ]);
    expect(story.profiles?.map((p) => p.id)).toEqual([...PROFILE_IDS]);
    expect(story.endings.every((ending) => Boolean(ending.result))).toBe(true);
    expect(validateStory(story)).toEqual([]);
  });

  it('el validador revisa las variantes de género de todos los textos nuevos', () => {
    const bad = clone();
    bad.welcome = '{a|b}';
    bad.modeQuestion!.prompt = '{a|b}';
    bad.modeQuestion!.options[0]!.label = '{a|b}';
    bad.profiles![0]!.name = '{a|b}';
    bad.profiles![0]!.message = '{a|b}';
    bad.endings[0]!.result = '{a|b}';
    expect(validateStory(bad).filter((i) => i.code === 'BAD_GENDER_VARIANT')).toHaveLength(6);
  });

  it('la bienvenida y la pregunta de modo van antes de elegir género: no admiten variantes', () => {
    const early = clone();
    early.welcome = 'Hola, {viajero|viajera|neutro}.';
    early.modeQuestion!.prompt = '{uno|dos|tres}';
    early.modeQuestion!.options[0]!.label = '{uno|dos|tres}';
    expect(validateStory(early).filter((i) => i.code === 'BAD_GENDER_VARIANT')).toHaveLength(3);
  });

  it('la pregunta de modo ofrece cada género una vez y los perfiles son los cinco, sin repetir', () => {
    const mode = clone();
    mode.modeQuestion!.options[1]!.gender = 'viajero';
    expect(codes(mode)).toContain('BAD_MODE');
    const missing = clone();
    missing.profiles = missing.profiles!.slice(1);
    expect(codes(missing)).toContain('BAD_PROFILES');
    const repeated = clone();
    repeated.profiles![1]!.id = repeated.profiles![0]!.id;
    expect(codes(repeated)).toContain('BAD_PROFILES');
  });

  it('una decisión por sonido exige sonido en todas sus opciones y duración positiva', () => {
    const ok = clone();
    const scene = ok.scenes.find((s) => s.id === 'inicio')!;
    for (const choice of scene.choices) {
      choice.sound = { subtitle: '[PLACEHOLDER] Un zumbido', durationMs: 1500 };
    }
    expect(validateStory(ok)).toEqual([]);
    const partial = structuredClone(ok);
    delete partial.scenes.find((s) => s.id === 'inicio')!.choices[0]!.sound;
    expect(codes(partial)).toContain('BAD_SOUND');
    const zero = structuredClone(ok);
    zero.scenes.find((s) => s.id === 'inicio')!.choices[0]!.sound!.durationMs = 0;
    expect(codes(zero)).toContain('BAD_SOUND');
  });
});

describe('sonido', () => {
  const withSounds = (): Story => {
    const s = clone();
    s.scenes
      .find((scene) => scene.id === 'inicio')!
      .choices.forEach((choice, index) => {
        choice.sound = {
          subtitle: `[PLACEHOLDER] {Un ruido|Un ruido|Algo} ${index + 1}`,
          durationMs: 1000 + index * 500,
          ...(index === 0 ? { src: '/sounds/uno.mp3' } : {}),
        };
      });
    return s;
  };

  it('la vista pública lleva el sonido de cada opción, con el subtítulo ya resuelto', () => {
    const s = withSounds();
    const scene = s.scenes.find((candidate) => candidate.id === 'inicio')!;
    const view = toPublicScene(s, scene, { ...initialState(s), gender: 'neutro' });
    expect(view.choices[0]!.sound).toEqual({
      subtitle: '[PLACEHOLDER] Algo 1',
      durationMs: 1000,
      src: '/sounds/uno.mp3',
    });
    expect(view.choices[1]!.sound).toEqual({ subtitle: '[PLACEHOLDER] Algo 2', durationMs: 1500 });
    expect(JSON.stringify(view)).not.toContain('nextSceneId');
  });

  it('suma lo que duran los sonidos seguidos; sin sonidos, nada', () => {
    const s = withSounds();
    const scene = s.scenes.find((candidate) => candidate.id === 'inicio')!;
    expect(soundSequenceMs(scene.choices)).toBe(4500);
    expect(soundSequenceMs([{}, {}])).toBe(0);
  });

  it('la palabra de «herido» admite variantes de género y se revisa', () => {
    expect(story.woundedLabel).toContain('|');
    const bad = clone();
    bad.woundedLabel = '{herido|herida}';
    expect(codes(bad)).toContain('BAD_GENDER_VARIANT');
  });
});

describe('perfil del informe: el primero que se cumpla', () => {
  const escape = { kind: 'completed' as const };
  const fail = { kind: 'failed' as const };

  it('escapó después de la celda (aunque tenga objetos)', () => {
    expect(profileOf(state({ jailUsed: true, detections: 2, items: ['x'] }), escape)).toBe(
      'escaped-after-jail',
    );
  });
  it('escapó con 0 detecciones', () => {
    expect(profileOf(state({ items: ['x'] }), escape)).toBe('escaped-unseen');
  });
  it('escapó con algún objeto', () => {
    expect(profileOf(state({ detections: 1, items: ['x'] }), escape)).toBe('escaped-with-items');
  });
  it('escapó sin objetos', () => {
    expect(profileOf(state({ detections: 1 }), escape)).toBe('escaped-without-items');
  });
  it('no escapó, pase lo que pase', () => {
    expect(profileOf(state({ jailUsed: true, items: ['x'] }), fail)).toBe('not-escaped');
    expect(profileOf(state({}), fail)).toBe('not-escaped');
  });
});
