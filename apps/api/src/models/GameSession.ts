import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export const GAME_SESSION_STATUSES = ['in_progress', 'completed', 'failed', 'abandoned'] as const;

const pathStepSchema = new Schema(
  {
    sceneId: { type: String, required: true },
    choiceId: { type: String, required: true },
    at: { type: Date, required: true },
    /** Se acabó el tiempo y el servidor eligió al azar. */
    timedOut: { type: Boolean },
    /** «Continuar» automático: no cuenta como decisión tomada. */
    auto: { type: Boolean },
  },
  { _id: false },
);

/** Orden en que se mostraron las decisiones de una escena en esta partida (lo decide el servidor). */
const choiceOrderSchema = new Schema(
  {
    sceneId: { type: String, required: true },
    ids: { type: [String], required: true },
  },
  { _id: false },
);

/**
 * Último punto de control de la partida: el estado al ENTRAR a una escena marcada en la historia. Solo lo escribe el
 * servidor y nunca sale al jugador (la respuesta solo avisa si hay uno). El camino no se copia: como solo crece, basta
 * recordar cuántos pasos llevaba (`pathLength`).
 */
const checkpointSchema = new Schema(
  {
    sceneId: { type: String, required: true },
    detections: { type: Number, required: true, min: 0 },
    items: { type: [String], default: [] },
    jailUsed: { type: Boolean, default: false },
    wounded: { type: Boolean, default: false },
    met: { type: [String], default: [] },
    choiceOrders: { type: [choiceOrderSchema], default: [] },
    pathLength: { type: Number, required: true, min: 0 },
    takenAt: { type: Date, required: true },
  },
  { _id: false },
);

/**
 * Partida de una persona. Solo se guardan el camino, las decisiones y el final. Fija la versión de la historia; cada
 * decisión se valida contra la escena actual con una actualización condicionada (el doble envío no avanza dos veces).
 */
const gameSessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    bookId: { type: Schema.Types.ObjectId, ref: 'Book', required: true },
    storyId: { type: Schema.Types.ObjectId, ref: 'GameStory', required: true },
    storyVersion: { type: Number, required: true },
    attemptNumber: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: [...GAME_SESSION_STATUSES],
      required: true,
      default: 'in_progress',
    },
    currentSceneId: { type: String, required: true },
    /**
     * Estado de la partida (Juego v2). Solo lo escribe el servidor y nunca sale tal cual: el jugador ve la escena pública.
     * Las partidas anteriores no lo tienen y se leen con valores por defecto.
     */
    gender: { type: String, enum: ['viajero', 'viajera', 'neutro'], default: 'neutro' },
    orbColor: { type: String, default: '' },
    /** «Sin límite de tiempo» (accesibilidad): sin vencimiento y anotado en el informe. */
    noTimeLimit: { type: Boolean, default: false },
    detections: { type: Number, default: 0, min: 0 },
    items: { type: [String], default: [] },
    jailUsed: { type: Boolean, default: false },
    /** El personaje quedó herido. */
    wounded: { type: Boolean, default: false },
    /** Orden mezclado de las decisiones, por escena: se fija la primera vez y no cambia al recargar. */
    choiceOrders: { type: [choiceOrderSchema], default: [] },
    met: { type: [String], default: [] },
    /** Último punto de control alcanzado (ausente si todavía no pasó por ninguno). */
    checkpoint: { type: checkpointSchema },
    /** Si esta partida nació de volver al punto de control de otra: esa partida (cerrada tal cual). */
    resumedFromId: { type: Schema.Types.ObjectId, ref: 'GameSession' },
    /** Desde cuándo se sirve la escena actual y cuándo vence su decisión (hora del servidor; sin límite = ausente). */
    servedAt: { type: Date },
    deadlineAt: { type: Date },
    /** Contador de transiciones: cada cambio lo exige y lo incrementa (un doble envío no avanza dos veces). */
    rev: { type: Number, default: 0, min: 0 },
    path: { type: [pathStepSchema], default: [] },
    endingKey: { type: String },
    isTest: { type: Boolean, required: true, default: false },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date },
    /** TTL: solo mientras la partida está en curso (se quita al terminar). */
    expireAt: { type: Date },
  },
  { timestamps: true },
);

gameSessionSchema.index({ userId: 1, bookId: 1, startedAt: -1 });
// Una sola partida en curso por persona y libro (las de prueba no cuentan).
gameSessionSchema.index(
  { userId: 1, bookId: 1 },
  { unique: true, partialFilterExpression: { status: 'in_progress', isTest: false } },
);
// De una partida terminada nace como mucho UNA retomada (el doble clic no abre dos).
gameSessionSchema.index(
  { resumedFromId: 1 },
  { unique: true, partialFilterExpression: { resumedFromId: { $exists: true } } },
);
gameSessionSchema.index({ storyId: 1, endingKey: 1 });
gameSessionSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export type GameSessionAttrs = InferSchemaType<typeof gameSessionSchema>;
export type GameSessionDoc = HydratedDocument<GameSessionAttrs>;
export const GameSession = model('GameSession', gameSessionSchema, 'gameSessions');
