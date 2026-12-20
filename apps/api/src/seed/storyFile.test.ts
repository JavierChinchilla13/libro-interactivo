import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ejemploEstadoStory } from '@libro/game-core';
import { describe, expect, it } from 'vitest';
import { loadStoryFile, StoryFileError, summarizeStory } from './storyFile.js';

const CLOUD = 'https://res.cloudinary.com/demo/image/upload/libro';

/** Direcciones de fuera: ni el sitio propio ni Cloudinary. */
const FOREIGN = [
  'https://example.test/a',
  'https://res.cloudinary.com.otro.test/a',
  'https://res.cloudinary.com@otro.test/a',
  'https://otro.test/https://res.cloudinary.com/a',
  'https://res.cloudinary.com',
  'http://res.cloudinary.com/demo/a',
];

const dir = mkdtempSync(join(tmpdir(), 'juego-'));
const write = (name: string, value: unknown) => {
  const path = join(dir, name);
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
  return path;
};

describe('carga de la historia desde un JSON local', () => {
  it('lee una historia válida y la resume sin texto', () => {
    const story = loadStoryFile(write('ok.json', ejemploEstadoStory));
    const summary = summarizeStory(story);
    expect(summary).toMatchObject({
      scenes: 12,
      endings: 3,
      endingsByCategory: { death: 1, captured: 1, escape: 1 },
      items: ['tarjeta', 'mapa'],
      mapItems: 1,
      timedScenes: 3,
      detectionScenes: 2,
      lockedChoices: 3,
      issues: [],
    });
    // El resumen solo lleva cantidades, ids y códigos: ningún texto de la historia.
    const json = JSON.stringify(summary);
    expect(json).not.toContain('PLACEHOLDER');
  });

  it('un archivo ilegible o con otra forma falla sin repetir su contenido', () => {
    expect(() => loadStoryFile(join(dir, 'no-existe.json'))).toThrow(StoryFileError);
    expect(() => loadStoryFile(write('roto.json', '{ no es json'))).toThrow(StoryFileError);
    const secret = 'TEXTO-SECRETO-DE-LA-AUTORA';
    const bad = structuredClone(ejemploEstadoStory) as unknown as Record<string, unknown>;
    bad['startSceneId'] = 7;
    bad['campoNuevo'] = secret;
    try {
      loadStoryFile(write('forma.json', bad));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(StoryFileError);
      const shown = JSON.stringify([(error as Error).message, (error as StoryFileError).details]);
      expect(shown).not.toContain(secret);
      expect(shown).toContain('startSceneId');
    }
  });

  it('el resumen informa los problemas del validador solo con código y escena', () => {
    const story = structuredClone(ejemploEstadoStory);
    story.scenes[0]!.text += ' {solo|dos}';
    const summary = summarizeStory(story);
    expect(summary.issues).toEqual([{ code: 'BAD_GENDER_VARIANT', sceneId: 'inicio' }]);
  });
});

describe('formato ampliado (bienvenida, modo, perfiles, resultado, sonidos, ambientes)', () => {
  it('lo acepta, lo guarda en la base y el resumen lo cuenta sin texto', async () => {
    const full = structuredClone(ejemploEstadoStory);
    full.ambience = {
      general: { url: `${CLOUD}/g.png`, alt: 'general', width: 16, height: 9 },
    };
    const scene = full.scenes.find((s) => s.id === 'inicio')!;
    for (const choice of scene.choices) {
      choice.sound = { subtitle: '[PLACEHOLDER] Zumbido', durationMs: 1500 };
    }
    const story = loadStoryFile(write('completa.json', full));
    expect(story).toMatchObject({
      welcome: full.welcome,
      modeQuestion: full.modeQuestion,
      profiles: full.profiles,
      ambience: full.ambience,
    });
    expect(story.endings[0]?.result).toBe(full.endings[0]?.result);
    expect(summarizeStory(story)).toMatchObject({
      welcome: true,
      modeOptions: 3,
      profiles: 5,
      endingsWithResult: 3,
      soundScenes: 1,
      ambienceImages: 1,
      issues: [],
    });
    expect(JSON.stringify(summarizeStory(story))).not.toContain('PLACEHOLDER');
  });

  it('acepta variantes, prefijos y aviso, los cuenta sin texto y rechaza condiciones mal formadas', () => {
    const full = structuredClone(ejemploEstadoStory);
    const start = full.scenes.find((s) => s.id === 'inicio')!;
    const nextId = start.choices[0]!.nextSceneId;
    const next = full.scenes.find((s) => s.id === nextId)!;
    start.variants = [{ when: { detections: { eq: 0 } }, text: '[PLACEHOLDER] Variante' }];
    next.prefix = [{ when: { fromScene: ['inicio'] }, text: '[PLACEHOLDER] Prefijo' }];
    next.notice = { text: '[PLACEHOLDER] Aviso', buttonLabel: 'Entendido' };
    next.checkpoint = true;
    const story = loadStoryFile(write('variantes.json', full));
    const summary = summarizeStory(story);
    expect(summary).toMatchObject({
      variantScenes: 1,
      prefixScenes: 1,
      noticeScenes: 1,
      checkpointScenes: 1,
      issues: [],
    });
    expect(JSON.stringify(summary)).not.toContain('PLACEHOLDER');
    expect(story.scenes.find((s) => s.id === nextId)?.notice?.buttonLabel).toBe('Entendido');

    for (const bad of [
      { when: { raro: 1 }, text: 'x' },
      { when: { detections: { eq: -1 } }, text: 'x' },
      { when: { fromScene: [] }, text: 'x' },
      { when: { jailUsed: true } },
      { when: { jailUsed: true }, text: 'x', dropFirstSentence: true },
    ]) {
      const wrong = structuredClone(full);
      wrong.scenes.find((s) => s.id === 'inicio')!.variants = [bad as never];
      expect(() => loadStoryFile(write('mala.json', wrong))).toThrow(StoryFileError);
    }
  });

  it('guarda la palabra de «herido» y las direcciones de los sonidos, solo del sitio o de Cloudinary', () => {
    const full = structuredClone(ejemploEstadoStory);
    full.sounds = { typing: '/sounds/teclado.mp3', escape: `${CLOUD}/salida.mp3` };
    const story = loadStoryFile(write('sonidos.json', full));
    expect(story.sounds).toEqual(full.sounds);
    expect(story.woundedLabel).toBe(full.woundedLabel);
    for (const bad of [
      'javascript:alert(1)',
      'http://example.test/a.mp3',
      '//otro.test/a.mp3',
      // El navegador lee «\» como «/»: también lleva a otro sitio.
      '/\\otro.test/a.mp3',
      ...FOREIGN,
    ]) {
      const wrong = structuredClone(full);
      wrong.sounds = { error: bad };
      expect(() => loadStoryFile(write('mala.json', wrong)), bad).toThrow(StoryFileError);
      const option = structuredClone(full);
      option.scenes[0]!.choices[0]!.sound = { subtitle: 'x', durationMs: 500, src: bad };
      expect(() => loadStoryFile(write('opcion.json', option)), bad).toThrow(StoryFileError);
    }
  });

  it('las imágenes de la historia siguen la misma regla de direcciones que los sonidos', () => {
    const image = (url: string) => ({ url, alt: 'x', width: 16, height: 9 });
    const good = structuredClone(ejemploEstadoStory);
    good.ambience = { general: image(`${CLOUD}/fondo.jpg`) };
    good.scenes[0]!.background = { type: 'image', image: image('/fondos/uno.jpg') };
    expect(loadStoryFile(write('imagenes.json', good)).ambience).toEqual(good.ambience);
    for (const bad of ['//otro.test/a.jpg', '/\\otro.test/a.jpg', ...FOREIGN]) {
      const ambience = structuredClone(good);
      ambience.ambience = { bright: image(bad) };
      expect(() => loadStoryFile(write('ambiente.json', ambience))).toThrow(StoryFileError);
      const scene = structuredClone(good);
      scene.scenes[0]!.background = { type: 'image', image: image(bad) };
      expect(() => loadStoryFile(write('escena.json', scene))).toThrow(StoryFileError);
      const layer = structuredClone(good);
      layer.scenes[0]!.layers = [
        { id: 'l1', kind: 'image', x: 50, y: 50, width: 20, image: image(bad) },
      ];
      expect(() => loadStoryFile(write('capa.json', layer))).toThrow(StoryFileError);
    }
  });

  it('rechaza un campo mal formado sin repetir su valor', () => {
    const bad = structuredClone(ejemploEstadoStory) as unknown as {
      profiles: { id: string }[];
    };
    bad.profiles[0]!.id = 'PERFIL-SECRETO';
    expect(() => loadStoryFile(write('perfil.json', bad))).toThrow(StoryFileError);
  });
});
