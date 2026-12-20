import { z } from 'zod';
import { imageRefSchema, objectIdSchema } from './common.js';
import { readerAppearanceSchema, readerQuestionAppearanceSchema } from './quizAppearance.js';
import { publicBookSummarySchema } from './site.js';
import { fieldSlugSchema, fieldVisualKeySchema } from './wiki.js';

/**
 * Contratos de los quizzes.
 * Hay dos mitades: la DEFINICIÓN del quiz (la ve y edita el panel; incluye `resultKey`) y los
 * PAYLOADS DEL LECTOR (nunca incluyen `resultKey` ni resultados antes de completar el quiz).
 */

// ---------------------------------------------------------------------------
// Definición del quiz (borrador y snapshot)
// ---------------------------------------------------------------------------

/** Identificador estable dentro del quiz (`etapa-1`, `p3`, `r-fuego`…). */
export const quizIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, 'Usa letras, números, guiones y guion bajo (máx. 64)');

export const videoRefSchema = z.object({
  provider: z.literal('cloudinary'),
  publicId: z.string().min(1),
  url: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  durationSeconds: z.number().positive(),
  posterUrl: z.string().min(1).optional(),
  alt: z.string(),
});
export type VideoRef = z.infer<typeof videoRefSchema>;

/** Imagen o video corto de un resultado (el video solo existe aquí; los fondos del sitio nunca son video). */
export const mediaSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('image'), image: imageRefSchema }),
  z.object({ kind: z.literal('video'), video: videoRefSchema }),
]);
export type Media = z.infer<typeof mediaSchema>;
export type MediaInput = z.input<typeof mediaSchema>;

/** Secuencia narrativa: líneas que aparecen una a una y un efecto visual con nombre (lo dibuja el frontend). */
export const revealSchema = z.object({
  lines: z.array(z.string().min(1).max(300)).max(12),
  effect: z.string().min(1).max(60).optional(),
});
export type Reveal = z.infer<typeof revealSchema>;

export const quizSettingsSchema = z.object({
  /** En `false` el quiz se juega una sola vez. */
  allowRetake: z.boolean().default(true),
  /** En `true` el resultado muestra el porcentaje de cada resultado. */
  showBreakdown: z.boolean().default(false),
  /** Líneas comunes previas al resultado (p. ej. «Tus resultados se están decodificando…»). */
  revealIntro: revealSchema.optional(),
});
export type QuizSettings = z.infer<typeof quizSettingsSchema>;

export const answerDefSchema = z.object({
  id: quizIdSchema,
  text: z.string().min(1).max(500),
  /** Resultado al que suma esta respuesta; debe existir en los `results` de la misma etapa. */
  resultKey: quizIdSchema,
  /** «Dejar al final»: al barajar las respuestas, esta se queda al final (p. ej. «Ninguna de las anteriores»). */
  pinLast: z.boolean().optional(),
});

export const questionDefSchema = z.object({
  id: quizIdSchema,
  text: z.string().min(1).max(1000),
  image: imageRefSchema.optional(),
  answers: z.array(answerDefSchema).min(2).max(12),
  /**
   * «Dejar al final»: al barajar las preguntas de la etapa, esta se queda al final (las fijas conservan el orden de la
   * autora entre sí). Solo cuenta si la etapa mezcla sus preguntas.
   */
  pinLast: z.boolean().optional(),
});

export const stageDefSchema = z.object({
  id: quizIdSchema,
  order: z.number().int().min(1),
  title: z.string().min(1).max(120).optional(),
  shuffleQuestions: z.boolean().default(true),
  /**
   * Las respuestas de cada pregunta se barajan (por intento: el orden se decide al iniciar la etapa y se guarda). Un
   * quiz publicado sin este campo se lee como `true`.
   */
  shuffleAnswers: z.boolean().default(true),
  /** Etapa condicional: solo se ejecuta si el resultado de `conditionStageId` fue `conditionResultKey`. */
  conditionStageId: quizIdSchema.optional(),
  conditionResultKey: quizIdSchema.optional(),
  /** El resultado de esta etapa es el resultado final del quiz. */
  producesFinal: z.boolean(),
  questions: z.array(questionDefSchema).min(1).max(60),
});
export type StageDef = z.infer<typeof stageDefSchema>;

export const factSchema = z.object({
  label: z.string().min(1).max(80),
  value: z.string().min(1).max(500),
});

export const resultDefSchema = z.object({
  key: quizIdSchema,
  stageId: quizIdSchema,
  title: z.string().min(1).max(160),
  /** HTML sanitizado en el servidor al guardar (la edición llega en la fase 7). */
  description: z.string().max(20_000).optional(),
  media: mediaSchema.optional(),
  reveal: revealSchema.optional(),
  facts: z.array(factSchema).max(12).optional(),
  /** Campo de poder (`slug` en la wiki) al que pertenece este resultado: da el fondo animado al terminar. */
  fieldSlug: fieldSlugSchema.optional(),
});
export type ResultDef = z.infer<typeof resultDefSchema>;

/** Contenido completo de un quiz: lo mismo en el borrador (`quizzes.draft`) y en cada `quizVersions`. */
export const quizContentSchema = z.object({
  title: z.string().min(1).max(160),
  instructionsHtml: z.string().max(20_000),
  image: imageRefSchema.optional(),
  settings: quizSettingsSchema,
  stages: z.array(stageDefSchema).min(1).max(20),
  results: z.array(resultDefSchema).min(2).max(60),
});
export type QuizContent = z.infer<typeof quizContentSchema>;

// ---------------------------------------------------------------------------
// Payloads del lector (sin `resultKey` en preguntas ni respuestas)
// ---------------------------------------------------------------------------

export const readerAnswerSchema = z.object({ id: quizIdSchema, text: z.string() });
export const readerQuestionSchema = z.object({
  id: quizIdSchema,
  text: z.string(),
  image: imageRefSchema.optional(),
  answers: z.array(readerAnswerSchema),
  /** Fondo, velo y acento propios de esta pregunta (solo si la autora los personalizó): decoración. */
  appearance: readerQuestionAppearanceSchema.optional(),
});
export const stagePayloadSchema = z.object({
  stageId: quizIdSchema,
  title: z.string().optional(),
  /** Ya barajadas por el servidor. */
  questions: z.array(readerQuestionSchema),
});
export type StagePayload = z.infer<typeof stagePayloadSchema>;

/** Resultado entregado SOLO tras completar el quiz. */
export const resultPayloadSchema = z.object({
  key: quizIdSchema,
  title: z.string(),
  description: z.string().optional(),
  media: mediaSchema.optional(),
  /** Secuencia previa común a todos los resultados del quiz. */
  revealIntro: revealSchema.optional(),
  /** Secuencia propia de este resultado. */
  reveal: revealSchema.optional(),
  facts: z.array(factSchema).optional(),
  /** Fondo animado del campo de este resultado (solo existe en el resultado final, tras completar). */
  visual: z.object({ key: fieldVisualKeySchema, fieldName: z.string() }).optional(),
  /** Solo si el quiz tiene `showBreakdown`: porcentaje de cada resultado alcanzado (suma 100). */
  distribution: z
    .array(
      z.object({ key: quizIdSchema, title: z.string(), percent: z.number().int().min(0).max(100) }),
    )
    .optional(),
});
export type ResultPayload = z.infer<typeof resultPayloadSchema>;

export const quizIntroResponseSchema = z.object({
  id: objectIdSchema,
  bookId: objectIdSchema,
  title: z.string(),
  instructionsHtml: z.string(),
  image: imageRefSchema.optional(),
  allowRetake: z.boolean(),
  /** `completed` = ya tiene un resultado. */
  status: z.enum(['available', 'completed']),
  completedCount: z.number().int().min(0),
  inProgressAttemptId: objectIdSchema.optional(),
  /** `false` en un quiz de una sola vez que ya se completó. */
  canStart: z.boolean(),
  /**
   * Solo decoración (fondo, velo y acento). Viaja únicamente aquí —con sesión y desbloqueo en cada petición—: nunca en
   * listas, en `/books*` ni en los payloads de intento o resultado. Sin `resultKey` ni nada que revele un resultado.
   */
  appearance: readerAppearanceSchema.optional(),
});
export type QuizIntroResponse = z.infer<typeof quizIntroResponseSchema>;

export const attemptStageResponseSchema = z.object({
  attemptId: objectIdSchema,
  status: z.literal('in_progress'),
  stage: stagePayloadSchema,
});
export const attemptCompletedResponseSchema = z.object({
  attemptId: objectIdSchema,
  status: z.literal('completed'),
  result: resultPayloadSchema,
});
/** Respuesta de iniciar un intento y de enviar las respuestas de una etapa. */
export const attemptResponseSchema = z.discriminatedUnion('status', [
  attemptStageResponseSchema,
  attemptCompletedResponseSchema,
]);
export type AttemptResponse = z.infer<typeof attemptResponseSchema>;

/** Respuestas de UNA etapa: exactamente una respuesta por cada pregunta de la etapa. */
export const submitAnswersRequestSchema = z.object({
  answers: z
    .array(z.object({ questionId: quizIdSchema, answerId: quizIdSchema }))
    .min(1)
    .max(60),
});
export type SubmitAnswersRequest = z.infer<typeof submitAnswersRequestSchema>;

export const attemptParamsSchema = z.object({ attemptId: objectIdSchema });
export const attemptStageParamsSchema = z.object({
  attemptId: objectIdSchema,
  stageId: quizIdSchema,
});
export const quizParamsSchema = z.object({ quizId: objectIdSchema });

// --- Resultados del lector ---

export const resultHistoryItemSchema = z.object({
  attemptId: objectIdSchema,
  attemptNumber: z.number().int().min(1),
  version: z.number().int().min(1),
  completedAt: z.string(),
  resultTitle: z.string(),
});

export const quizResultsResponseSchema = z.object({
  quizId: objectIdSchema,
  /** El libro del quiz (para volver a los resultados de ese libro). */
  bookId: objectIdSchema,
  title: z.string(),
  allowRetake: z.boolean(),
  /** Resultado vigente = el del último intento completado. */
  current: z.object({
    attemptId: objectIdSchema,
    completedAt: z.string(),
    result: resultPayloadSchema,
  }),
  history: z.array(resultHistoryItemSchema),
});
export type QuizResultsResponse = z.infer<typeof quizResultsResponseSchema>;

export const resultsListQuerySchema = z.object({ bookId: objectIdSchema });
export const resultsListResponseSchema = z.object({
  results: z.array(
    z.object({
      quizId: objectIdSchema,
      title: z.string(),
      order: z.number().int(),
      attemptsCompleted: z.number().int().min(1),
      completedAt: z.string(),
      resultTitle: z.string(),
      media: mediaSchema.optional(),
      /** Campo del resultado vigente (solo clave visual y nombre), igual que en el detalle del resultado. */
      visual: z.object({ key: fieldVisualKeySchema, fieldName: z.string() }).optional(),
    }),
  ),
});
export type ResultsListResponse = z.infer<typeof resultsListResponseSchema>;

// --- Progreso ---

export const experienceStatusSchema = z.enum(['locked', 'available', 'completed']);
export const progressQuerySchema = z.object({ bookId: objectIdSchema });
export const progressResponseSchema = z.object({
  bookId: objectIdSchema,
  experiences: z.array(
    z.object({
      /** `game`: el juego del libro, siempre la última experiencia (su `id` es el de la historia). */
      kind: z.enum(['quiz', 'game']),
      id: objectIdSchema,
      title: z.string(),
      order: z.number().int(),
      status: experienceStatusSchema,
      /** Por qué está bloqueado: falta completar el anterior (con su nombre) o aún no se escaneó su QR. */
      lockedBy: z
        .discriminatedUnion('reason', [
          z.object({ reason: z.literal('order'), waitingFor: z.string() }),
          z.object({ reason: z.literal('qr') }),
        ])
        .optional(),
      inProgress: z.boolean(),
      allowRetake: z.boolean(),
    }),
  ),
  /** Se fija al completar todos los quizzes y el juego (el juego llega en la fase 10). */
  bookCompleted: z.boolean(),
});
export type ProgressResponse = z.infer<typeof progressResponseSchema>;

// ---------------------------------------------------------------------------
// Administración (mínima en la fase 6; el editor completo llega en la fase 7)
// ---------------------------------------------------------------------------

/**
 * Dónde está un problema de la revisión, para que el editor abra la pestaña y lleve a ese elemento. `label` es la
 * ubicación en palabras de la autora («Etapa 1 · Pregunta 3 «¿Qué harías…» · Respuesta 2»); `field` dice qué campo
 * enfocar dentro del elemento (por ejemplo `resultKey`: el selector «Resultado al que suma esta respuesta»).
 */
export const quizIssueWhereSchema = z.object({
  tab: z.enum(['general', 'etapas', 'resultados']),
  label: z.string(),
  stageId: z.string().optional(),
  questionId: z.string().optional(),
  answerId: z.string().optional(),
  resultKey: z.string().optional(),
  field: z.string().optional(),
});
export type QuizIssueWhere = z.infer<typeof quizIssueWhereSchema>;

export const quizIssueSchema = z.object({
  code: z.string(),
  /** Dónde está el problema, p. ej. `stages.etapa-1.questions.p3`. */
  path: z.string().optional(),
  /** En español y con la ubicación delante («Etapa 1 · Pregunta 3: …»). Nunca un mensaje crudo de Zod. */
  message: z.string(),
  where: quizIssueWhereSchema.optional(),
});
export type QuizIssue = z.infer<typeof quizIssueSchema>;

export const quizValidationResponseSchema = z.object({
  valid: z.boolean(),
  errors: z.array(quizIssueSchema),
  warnings: z.array(quizIssueSchema),
});
export type QuizValidationResponse = z.infer<typeof quizValidationResponseSchema>;

export const publishQuizResponseSchema = z.object({
  quizId: objectIdSchema,
  version: z.number().int().min(1),
  publishedAt: z.string(),
  warnings: z.array(quizIssueSchema),
});
export type PublishQuizResponse = z.infer<typeof publishQuizResponseSchema>;

// --- «Tus libros» del panel del lector ---

/**
 * Cómo se muestra un libro en «Tus libros»:
 * - `open`: publicado y ya abierto (canjeó el QR de su primer quiz): portada, progreso y entrada.
 * - `locked`: publicado pero sin abrir: solo portada y título (públicos) con candado; nada más.
 * - `upcoming`: «próximamente», solo si la autora lo encendió para el panel; con cuenta atrás si hay fecha.
 */
export const libraryAccessSchema = z.enum(['open', 'locked', 'upcoming']);
export type LibraryAccess = z.infer<typeof libraryAccessSchema>;

export const readerLibraryResponseSchema = z.object({
  books: z.array(
    z.object({
      /** Solo datos públicos del libro (portada, título, lema, fecha, tema). */
      book: publicBookSummarySchema,
      access: libraryAccessSchema,
      /**
       * Solo para el EQUIPO (modo prueba): el libro aún no está publicado y por eso un lector no lo ve. `upcoming` =
       * «próximamente», `draft` = borrador. Ausente para los lectores y para los libros publicados.
       */
      unpublished: z.enum(['upcoming', 'draft']).optional(),
      /** Solo si `access === 'open'`: avance y siguiente paso (id, tipo y título; nada de contenido). */
      progress: z
        .object({
          done: z.number().int().min(0),
          total: z.number().int().min(0),
          nextExperience: z
            .object({ kind: z.enum(['quiz', 'game']), id: objectIdSchema, title: z.string() })
            .optional(),
          bookCompleted: z.boolean(),
        })
        .optional(),
      /** Solo si `access === 'open'` y ya completó un quiz con campo: «Tu campo» más reciente. Sin `fieldSlug`. */
      field: z.object({ key: fieldVisualKeySchema, fieldName: z.string() }).optional(),
    }),
  ),
});
export type ReaderLibraryResponse = z.infer<typeof readerLibraryResponseSchema>;
