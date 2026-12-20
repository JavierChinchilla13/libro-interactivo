import { readFileSync } from 'node:fs';
import {
  gameGenderSchema,
  gameImageSchema,
  hotspotSchema,
  sceneBackgroundSchema,
  sceneLayerSchema,
} from '@libro/shared';
import {
  endingCategory,
  ITEM_KINDS,
  PROFILE_IDS,
  STORY_SOUNDS,
  validateStory,
  type Story,
  type ValidationIssue,
} from '@libro/game-core';
import { z } from 'zod';

/**
 * Carga de la historia REAL desde un JSON local (el contenido es inédito: vive fuera del repositorio, en una carpeta que
 * git ignora, y NUNCA se imprime ni se registra). Aquí solo se valida la FORMA con Zod; el grafo lo valida el mismo
 * `validateStory` del motor.
 */
const id = z.string().min(1).max(80);
const text = z.string().max(20_000);

/**
 * La dirección de un sonido o de una imagen: del propio sitio (`/sounds/…`) o de Cloudinary. Nada más: ni otro dominio,
 * ni `javascript:`, ni `//otro-sitio`, ni `/\otro-sitio` (el navegador lee «\» como «/»).
 */
const mediaUrl = z
  .string()
  .max(500)
  .regex(/^(https:\/\/res\.cloudinary\.com\/|\/(?![/\\]))\S+$/);

const choiceSchema = z
  .object({
    id,
    label: text,
    hotspot: hotspotSchema.optional(),
    nextSceneId: id,
    requires: z
      .object({
        items: z.array(id).optional(),
        maxDetections: z.number().int().min(0).optional(),
      })
      .strict()
      .optional(),
    lockedHint: text.optional(),
    auto: z.literal(true).optional(),
    sound: z
      .object({
        subtitle: text,
        durationMs: z.number().int().min(1).max(60_000),
        src: mediaUrl.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

/** Condición de una variante o un prefijo (el mismo contrato cerrado que `Condition` de `@libro/game-core`). */
const conditionSchema = z
  .object({
    fromScene: z.array(id).min(1).optional(),
    viaChoice: z
      .array(z.object({ sceneId: id, choiceId: id }).strict())
      .min(1)
      .optional(),
    detections: z
      .object({
        eq: z.number().int().min(0).optional(),
        min: z.number().int().min(0).optional(),
        max: z.number().int().min(0).optional(),
      })
      .strict()
      .optional(),
    jailUsed: z.boolean().optional(),
    hasItem: z.array(id).min(1).optional(),
  })
  .strict();

const variantSchema = z.union([
  z.object({ when: conditionSchema, text }).strict(),
  z.object({ when: conditionSchema, dropFirstSentence: z.literal(true) }).strict(),
]);

const sceneSchema = z
  .object({
    id,
    title: text.optional(),
    background: sceneBackgroundSchema,
    layers: z.array(sceneLayerSchema).default([]),
    text,
    choices: z.array(choiceSchema).default([]),
    endingKey: id.optional(),
    timerSeconds: z.number().int().min(1).max(60).optional(),
    checkpoint: z.literal(true).optional(),
    onTimeout: z.string().min(1).max(80).optional(),
    variants: z.array(variantSchema).max(20).optional(),
    prefix: z
      .array(z.object({ when: conditionSchema, text }).strict())
      .max(20)
      .optional(),
    notice: z
      .object({ text, buttonLabel: z.string().min(1).max(60) })
      .strict()
      .optional(),
    effects: z
      .object({
        grantItem: z.array(id).optional(),
        detection: z.boolean().optional(),
        meet: z.array(id).optional(),
        wound: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const endingSchema = z
  .object({
    key: id,
    kind: z.enum(['completed', 'failed']),
    category: z.enum(['death', 'captured', 'escape']).optional(),
    title: text,
    text,
    result: text.optional(),
  })
  .strict();

export const storyFileSchema = z
  .object({
    title: z.string().min(1).max(160),
    schemaVersion: z.number().int().min(1).max(2).optional(),
    startSceneId: id,
    scenes: z.array(sceneSchema).min(1).max(500),
    endings: z.array(endingSchema).min(1).max(100),
    items: z
      .array(z.object({ id, name: text, kind: z.enum(ITEM_KINDS).optional() }).strict())
      .optional(),
    detection: z
      .object({
        threshold: z.number().int().min(1),
        jailSceneId: id,
        jailExitChoiceIds: z.array(id),
        lockedSceneId: id,
        caughtLabel: text.optional(),
      })
      .strict()
      .optional(),
    lockedHintTemplate: text.optional(),
    welcome: text.optional(),
    modeQuestion: z
      .object({
        prompt: text,
        options: z.array(z.object({ gender: gameGenderSchema, label: text }).strict()).max(3),
      })
      .strict()
      .optional(),
    profiles: z
      .array(z.object({ id: z.enum(PROFILE_IDS), name: text, message: text }).strict())
      .max(PROFILE_IDS.length)
      .optional(),
    sounds: z
      .object(
        Object.fromEntries(STORY_SOUNDS.map((name) => [name, mediaUrl.optional()])) as Record<
          (typeof STORY_SOUNDS)[number],
          z.ZodOptional<typeof mediaUrl>
        >,
      )
      .strict()
      .optional(),
    woundedLabel: text.optional(),
    ambience: z
      .object({
        general: gameImageSchema.strict().optional(),
        gloomy: gameImageSchema.strict().optional(),
        bright: gameImageSchema.strict().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  // Los esquemas de imagen son los del contrato; aquí, al cargar, se les exige además una dirección admitida.
  .superRefine((story, context) => {
    const images = [
      ...Object.entries(story.ambience ?? {}).map(
        ([mood, image]) => [['ambience', mood], image] as const,
      ),
      ...story.scenes.flatMap((scene, index) => [
        ...(scene.background.type === 'image'
          ? [[['scenes', index, 'background'], scene.background.image] as const]
          : []),
        ...scene.layers.flatMap((layer, at) =>
          layer.kind === 'image' ? [[['scenes', index, 'layers', at], layer.image] as const] : [],
        ),
      ]),
    ];
    for (const [path, image] of images) {
      if (image && !mediaUrl.safeParse(image.url).success) {
        context.addIssue({
          code: 'custom',
          path: [...path, 'url'],
          message: 'Dirección no admitida',
        });
      }
    }
  });

/** Error de carga SIN contenido de la historia: solo rutas de campo y códigos. */
export class StoryFileError extends Error {
  constructor(
    message: string,
    readonly details: string[] = [],
  ) {
    super(message);
  }
}

/** Lee y valida la forma del archivo. Nunca incluye valores del archivo en sus errores. */
export function loadStoryFile(path: string): Story {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new StoryFileError(
      'No se pudo leer el archivo de la historia (¿existe y es un JSON válido?)',
    );
  }
  const parsed = storyFileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new StoryFileError(
      'La forma del archivo de la historia no es válida',
      parsed.error.issues.map((issue) => `${issue.path.join('.') || '(raíz)'} [${issue.code}]`),
    );
  }
  return parsed.data as Story;
}

export interface StorySummary {
  scenes: number;
  endings: number;
  endingsByCategory: Record<'death' | 'captured' | 'escape', number>;
  items: string[];
  /** Objetos que el informe anota como mapa (los demás van entre las tarjetas). */
  mapItems: number;
  timedScenes: number;
  detectionScenes: number;
  lockedChoices: number;
  welcome: boolean;
  modeOptions: number;
  profiles: number;
  endingsWithResult: number;
  /** Escenas con decisión por sonido. */
  soundScenes: number;
  /** Escenas con variantes de texto, con prefijos y con aviso (solo conteos). */
  variantScenes: number;
  prefixScenes: number;
  noticeScenes: number;
  /** Escenas que guardan un punto de control (solo el conteo). */
  checkpointScenes: number;
  ambienceImages: number;
  issues: { code: string; sceneId?: string }[];
}

/** Resumen para la consola: cantidades e ids, NUNCA texto de la historia (ni los mensajes del validador). */
export function summarizeStory(
  story: Story,
  issues: ValidationIssue[] = validateStory(story),
): StorySummary {
  const endingsByCategory = { death: 0, captured: 0, escape: 0 };
  for (const ending of story.endings) endingsByCategory[endingCategory(ending)] += 1;
  return {
    scenes: story.scenes.length,
    endings: story.endings.length,
    endingsByCategory,
    items: (story.items ?? []).map((item) => item.id),
    mapItems: (story.items ?? []).filter((item) => item.kind === 'map').length,
    timedScenes: story.scenes.filter((scene) => scene.timerSeconds !== undefined).length,
    detectionScenes: story.scenes.filter((scene) => scene.effects?.detection).length,
    lockedChoices: story.scenes.reduce(
      (total, scene) => total + scene.choices.filter((choice) => choice.requires).length,
      0,
    ),
    welcome: Boolean(story.welcome),
    modeOptions: story.modeQuestion?.options.length ?? 0,
    profiles: story.profiles?.length ?? 0,
    endingsWithResult: story.endings.filter((ending) => Boolean(ending.result)).length,
    variantScenes: story.scenes.filter((scene) => (scene.variants?.length ?? 0) > 0).length,
    prefixScenes: story.scenes.filter((scene) => (scene.prefix?.length ?? 0) > 0).length,
    checkpointScenes: story.scenes.filter((scene) => scene.checkpoint === true).length,
    noticeScenes: story.scenes.filter((scene) => scene.notice !== undefined).length,
    soundScenes: story.scenes.filter((scene) => scene.choices.some((choice) => choice.sound))
      .length,
    ambienceImages: Object.values(story.ambience ?? {}).filter(Boolean).length,
    issues: issues.map((issue) => ({
      code: issue.code,
      ...(issue.sceneId ? { sceneId: issue.sceneId } : {}),
    })),
  };
}
