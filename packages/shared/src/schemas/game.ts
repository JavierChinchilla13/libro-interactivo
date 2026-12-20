import { z } from 'zod';
import { objectIdSchema } from './common.js';

/**
 * Contrato del juego entre web y api. Lo que sale del servidor es siempre UNA escena en vista pública: sin el destino de
 * cada decisión (el cliente no puede deducir cuál es mortal). La historia vive en `@libro/game-core`.
 */

const percent = z.number().min(0).max(100);

export const gameImageSchema = z.object({
  url: z.string().min(1),
  alt: z.string(),
  width: z.number().positive(),
  height: z.number().positive(),
});

export const sceneBackgroundSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('color'), color: z.string().min(1).max(64) }),
  z.object({ type: z.literal('image'), image: gameImageSchema }),
]);

export const LAYER_ANIMATION_TYPES = ['float', 'drift', 'pulse', 'rise', 'sway'] as const;

const layerBase = {
  id: z.string().min(1),
  x: percent,
  y: percent,
  width: z.number().positive().max(200),
  zIndex: z.number().int().optional(),
  animation: z
    .object({
      type: z.enum(LAYER_ANIMATION_TYPES),
      durationMs: z.number().int().positive().optional(),
      delayMs: z.number().int().min(0).optional(),
    })
    .optional(),
};

export const sceneLayerSchema = z.discriminatedUnion('kind', [
  z.object({ ...layerBase, kind: z.literal('image'), image: gameImageSchema }),
  z.object({
    ...layerBase,
    kind: z.literal('shape'),
    shape: z.enum(['circle', 'rect', 'triangle']),
    color: z.string().min(1).max(64),
    aspect: z.number().positive().optional(),
  }),
]);

export const hotspotSchema = z.object({
  x: percent,
  y: percent,
  w: z.number().positive().max(100),
  h: z.number().positive().max(100),
});

/** Géneros con los que se resuelven las variantes del texto (el mismo orden que `@libro/game-core`). */
export const GAME_GENDERS = ['viajero', 'viajera', 'neutro'] as const;
export const gameGenderSchema = z.enum(GAME_GENDERS);

/**
 * Colores de la esfera-avatar (lista CONFIGURABLE: agregar uno es agregar una fila). `hue` es el
 * tono (0-360) con el que la web pinta la esfera con CSS.
 */
export const GAME_ORB_COLORS = [
  { id: 'azul', label: 'Azul', hue: 210 },
  { id: 'verde', label: 'Verde', hue: 140 },
  { id: 'violeta', label: 'Violeta', hue: 270 },
] as const;
export const gameOrbColorSchema = z
  .string()
  .refine((id) => GAME_ORB_COLORS.some((color) => color.id === id), 'Color de esfera no válido');

/**
 * Modo «sin prisa» (accesibilidad): quien lo activa juega sin límite de tiempo. Para quitarlo basta poner esto en `false`:
 * el servidor lo ignora aunque el cliente lo mande y la web no ofrece el interruptor.
 */
export const GAME_NO_RUSH_ENABLED = true;

/** Perfil con el que se empieza una partida. Todo es opcional para no romper a quien no manda cuerpo. */
export const gameStartRequestSchema = z
  .object({
    gender: gameGenderSchema.default('neutro'),
    orbColor: gameOrbColorSchema.default(GAME_ORB_COLORS[0].id),
    noTimeLimit: z.boolean().default(false),
  })
  .strict();
export type GameStartRequest = z.infer<typeof gameStartRequestSchema>;

export const publicChoiceSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  hotspot: hotspotSchema.optional(),
  /** Bloqueada: se ve en gris con su aviso y el servidor no la acepta. */
  locked: z.literal(true).optional(),
  lockedHint: z.string().optional(),
  /** «Continuar» de una escena de solo narración (o de captura): no cuenta como decisión tomada. */
  auto: z.literal(true).optional(),
  /** Decisión por sonido: suenan en el orden en que llegan las opciones; el subtítulo permite jugar en silencio. */
  sound: z
    .object({
      subtitle: z.string(),
      durationMs: z.number().int().positive(),
      src: z.string().min(1).optional(),
    })
    .optional(),
});

export const publicSceneSchema = z.object({
  id: z.string().min(1),
  title: z.string().optional(),
  background: sceneBackgroundSchema,
  layers: z.array(sceneLayerSchema),
  text: z.string(),
  choices: z.array(publicChoiceSchema),
  /** Segundos para decidir (el vencimiento real lo da `timer`). */
  timerSeconds: z.number().int().positive().optional(),
  /** Recuadro de advertencia (ya con el género resuelto): se muestra cada vez que se entra, antes del texto. */
  notice: z.object({ text: z.string().min(1), buttonLabel: z.string().min(1) }).optional(),
  ending: z
    .object({
      key: z.string(),
      kind: z.enum(['completed', 'failed']),
      /** `death` (muerte), `captured` (encierro definitivo) o `escape` (salida). */
      category: z.enum(['death', 'captured', 'escape']),
      title: z.string(),
      text: z.string(),
    })
    .optional(),
});
export type PublicGameScene = z.infer<typeof publicSceneSchema>;

export const gameSessionStatusSchema = z.enum(['in_progress', 'completed', 'failed', 'abandoned']);

/** Temporizador de la decisión actual, con la hora del SERVIDOR (el cliente corrige su desfase con `serverNow`). */
export const gameTimerSchema = z.object({
  seconds: z.number().int().positive(),
  deadlineAt: z.string().datetime(),
  serverNow: z.string().datetime(),
});

/**
 * Informe de desempeño de una partida terminada. Lo calcula el servidor del historial guardado; los nombres, el resultado
 * y el perfil salen de la historia, ya con el género resuelto. «Viajero» (el nombre de la cuenta) lo pone la web.
 */
export const gameReportSchema = z.object({
  /** «Resultado»: la frase o el nombre corto del final. */
  result: z.string(),
  durationSeconds: z.number().int().min(0),
  /** Decisiones tomadas: sin la selección de modo ni «Continuar»; un tiempo agotado cuenta. */
  decisions: z.number().int().min(0),
  /** Veces que se entró a una escena de detección. */
  detections: z.number().int().min(0),
  /** Tarjetas encontradas. Ausente si la historia no tiene tarjetas. */
  cards: z.array(z.string()).optional(),
  /** Si se encontró el mapa. Ausente si la historia no tiene mapa. */
  mapFound: z.boolean().optional(),
  /** Personajes que se conocieron. */
  met: z.array(z.string()),
  wounded: z.boolean(),
  /** La palabra con la que la historia anota la herida, con el género resuelto. Solo si quedó herido. */
  woundedLabel: z.string().optional(),
  wentToJail: z.boolean(),
  /** Finales distintos que la persona ya alcanzó en este juego (las partidas de prueba no se mezclan con las reales). */
  endingsDiscovered: z.object({
    found: z.number().int().min(0),
    total: z.number().int().min(0),
  }),
  /** Perfil de evaluación. Ausente si la historia no trae perfiles. */
  profile: z.object({ id: z.string(), name: z.string(), message: z.string() }).optional(),
  noTimeLimit: z.boolean(),
  ending: z.object({
    key: z.string(),
    kind: z.enum(['completed', 'failed']),
    category: z.enum(['death', 'captured', 'escape']),
  }),
});
export type GameReport = z.infer<typeof gameReportSchema>;

export const gameSessionResponseSchema = z.object({
  sessionId: objectIdSchema,
  bookId: objectIdSchema,
  title: z.string(),
  status: gameSessionStatusSchema,
  attemptNumber: z.number().int().min(1),
  /** Partida de prueba de un editor o administrador: no cuenta en el avance ni en las estadísticas. */
  isTest: z.boolean(),
  scene: publicSceneSchema,
  profile: z.object({
    gender: gameGenderSchema,
    orbColor: z.string(),
    noTimeLimit: z.boolean(),
  }),
  /** El reloj de la decisión actual, ya en marcha (arranca con el aviso de que la persona leyó la escena). */
  timer: gameTimerSchema.optional(),
  /** La decisión actual tiene límite de tiempo y su reloj aún no arrancó: la web avisa cuando ya se leyó. */
  pendingTimer: z.object({ seconds: z.number().int().positive() }).optional(),
  /** Si el tiempo se agotó, qué eligió el servidor (para mostrarlo). */
  resolution: z.object({ timedOut: z.literal(true), choiceLabel: z.string() }).optional(),
  /** Solo cuando la partida terminó. */
  report: gameReportSchema.optional(),
  /**
   * Solo en la respuesta de la acción que acaba de guardar un punto de control (al entrar a la escena marcada). Es
   * transitorio: no llega al recargar, reanudar ni volver al punto; no trae la escena ni cuántos puntos hay.
   */
  checkpointReached: z.boolean().optional(),
  /** Partida terminada con un punto de control al que se puede volver (solo el aviso; nada del grafo). */
  checkpointAvailable: z.boolean().optional(),
  /** Archivos de sonido propios de la historia; lo que falte lo sintetiza la web. */
  sounds: z
    .object({
      typing: z.string().min(1).optional(),
      timer: z.string().min(1).optional(),
      error: z.string().min(1).optional(),
      escape: z.string().min(1).optional(),
      /** Música de fondo, en bucle. Sin archivo, la web no ofrece el control. */
      music: z.string().min(1).optional(),
    })
    .optional(),
  /** Imágenes de ambiente de la historia: la general y, al terminar, la del tipo de final. */
  ambience: z
    .object({ general: gameImageSchema.optional(), mood: gameImageSchema.optional() })
    .optional(),
});
export type GameSessionResponse = z.infer<typeof gameSessionResponseSchema>;

/** Lo que se muestra antes de la primera escena: la bienvenida y la pregunta de modo de la historia, si las trae. */
export const gameIntroSchema = z.object({
  title: z.string(),
  welcome: z.string().optional(),
  modeQuestion: z
    .object({
      prompt: z.string(),
      options: z.array(z.object({ gender: gameGenderSchema, label: z.string() })).min(1),
    })
    .optional(),
});
export type GameIntro = z.infer<typeof gameIntroSchema>;

/** La partida en curso del libro (para reanudar sin crear una); `null` si no hay y toca elegir el perfil. */
export const gameCurrentResponseSchema = z.object({
  session: gameSessionResponseSchema.nullable(),
  /** Solo sin partida en curso. */
  intro: gameIntroSchema.optional(),
});
export type GameCurrentResponse = z.infer<typeof gameCurrentResponseSchema>;

export const gameChoiceRequestSchema = z.object({
  choiceId: z.string().min(1).max(80),
  /** La escena desde la que se eligió: si la partida ya avanzó, la decisión no se aplica a la nueva. */
  sceneId: z.string().min(1).max(80),
});
export type GameChoiceRequest = z.infer<typeof gameChoiceRequestSchema>;

/** «Ya leí la escena»: arranca el reloj de su decisión. Nada más que la escena desde la que se avisa. */
export const gameReadyRequestSchema = z
  .object({
    /** Si la partida ya avanzó, el aviso no arranca el reloj de la escena nueva. */
    sceneId: z.string().min(1).max(80),
  })
  .strict();
export type GameReadyRequest = z.infer<typeof gameReadyRequestSchema>;

/** Reiniciar: la partida en curso se cierra como abandonada (después la web empieza otra). */
export const gameAbandonResponseSchema = z.object({
  sessionId: objectIdSchema,
  status: z.literal('abandoned'),
});
export type GameAbandonResponse = z.infer<typeof gameAbandonResponseSchema>;

/** Filtro de la lista de historias del panel. */
export const adminGameStoriesQuerySchema = z.object({ bookId: objectIdSchema.optional() });
export type AdminGameStoriesQuery = z.infer<typeof adminGameStoriesQuerySchema>;

/** Panel de administración (solo lectura): la historia publicada de cada libro. */
export const adminGameStoryResponseSchema = z.object({
  stories: z.array(
    z.object({
      id: objectIdSchema,
      bookId: objectIdSchema,
      version: z.number().int(),
      status: z.enum(['draft', 'published', 'archived']),
      title: z.string(),
      sceneCount: z.number().int(),
      endingCount: z.number().int(),
      sourceHash: z.string(),
    }),
  ),
});
export type AdminGameStoriesResponse = z.infer<typeof adminGameStoryResponseSchema>;
