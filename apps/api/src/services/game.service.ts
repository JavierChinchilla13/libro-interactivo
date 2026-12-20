import {
  GAME_NO_RUSH_ENABLED,
  type AdminGameStoriesResponse,
  type GameCurrentResponse,
  type GameIntro,
  type GameReport,
  type GameAbandonResponse,
  type GameSessionResponse,
  type GameStartRequest,
} from '@libro/shared';
import {
  applyChoice,
  applyTimeout,
  effectiveChoices,
  endingCategory,
  indexScenes,
  initialState,
  isTimedScene,
  profileOf,
  resolveGenderText,
  soundSequenceMs,
  toPublicScene,
  type GameState,
  type Story,
  type Transition,
} from '@libro/game-core';
import { Types } from 'mongoose';
import { addDays, type Clock } from '../lib/clock.js';
import { AppError } from '../lib/errors.js';
import { isDuplicateKey } from '../lib/mongoErrors.js';
import { GameSession, type GameSessionDoc } from '../models/GameSession.js';
import { GameStory } from '../models/GameStory.js';
import { TEST_DATA_TTL_DAYS } from '../config/testMode.js';
import { isStaff, type Actor, type ProgressService } from './progress.service.js';
import { cryptoRandomInt, shuffle, type RandomInt } from './quiz-engine.js';

export interface GameDeps {
  progress: ProgressService;
  clock: Clock;
  /** Azar inyectable (el tiempo agotado elige una decisión al azar). */
  random?: RandomInt;
}

/** Una partida abandonada se limpia sola pasado este tiempo (TTL). */
const SESSION_TTL_DAYS = 30;

/**
 * Tolerancia de red: elegir hasta este tiempo DESPUÉS del vencimiento todavía cuenta (la petición pudo salir a tiempo y
 * tardar en llegar). Pasado este margen, la decisión se resuelve como tiempo agotado.
 */
export const TIMER_NETWORK_TOLERANCE_MS = 1500;
/** Margen para aceptar «se acabó el tiempo» un poco antes del vencimiento (el reloj del cliente va corregido, no exacto). */
export const TIMEOUT_EARLY_MS = 750;

type StoryLean = {
  _id: Types.ObjectId;
  bookId: Types.ObjectId;
  version: number;
  title: string;
  startSceneId: string;
  scenes: unknown;
  endings: unknown;
  schemaVersion?: number;
  items?: unknown;
  detection?: unknown;
  lockedHintTemplate?: string;
  welcome?: string;
  modeQuestion?: unknown;
  profiles?: unknown;
  ambience?: unknown;
  sounds?: unknown;
  woundedLabel?: string;
};

function toStory(doc: StoryLean): Story {
  return {
    title: doc.title,
    startSceneId: doc.startSceneId,
    scenes: doc.scenes as Story['scenes'],
    endings: doc.endings as Story['endings'],
    ...(doc.schemaVersion !== undefined ? { schemaVersion: doc.schemaVersion } : {}),
    ...(doc.items ? { items: doc.items as NonNullable<Story['items']> } : {}),
    ...(doc.detection ? { detection: doc.detection as NonNullable<Story['detection']> } : {}),
    ...(doc.lockedHintTemplate !== undefined ? { lockedHintTemplate: doc.lockedHintTemplate } : {}),
    ...(doc.welcome ? { welcome: doc.welcome } : {}),
    ...(doc.modeQuestion
      ? { modeQuestion: doc.modeQuestion as NonNullable<Story['modeQuestion']> }
      : {}),
    ...(doc.profiles ? { profiles: doc.profiles as NonNullable<Story['profiles']> } : {}),
    ...(doc.ambience ? { ambience: doc.ambience as NonNullable<Story['ambience']> } : {}),
    ...(doc.sounds ? { sounds: doc.sounds as NonNullable<Story['sounds']> } : {}),
    ...(doc.woundedLabel ? { woundedLabel: doc.woundedLabel } : {}),
  };
}

/** Lo que se muestra antes de la primera escena (sin variantes de género: todavía no se eligió modo). */
function introOf(story: Story): GameIntro {
  return {
    title: story.title,
    ...(story.welcome ? { welcome: story.welcome } : {}),
    ...(story.modeQuestion ? { modeQuestion: story.modeQuestion } : {}),
  };
}

/** La imagen general y, con la partida terminada, la del tipo de final. Nada si la historia no trae ninguna. */
function ambienceOf(
  story: Story,
  category: 'death' | 'captured' | 'escape' | undefined,
): GameSessionResponse['ambience'] {
  const general = story.ambience?.general;
  const mood =
    category === undefined
      ? undefined
      : story.ambience?.[category === 'escape' ? 'bright' : 'gloomy'];
  if (!general && !mood) return undefined;
  return { ...(general ? { general } : {}), ...(mood ? { mood } : {}) };
}

type SessionLike = Pick<
  GameSessionDoc,
  | 'currentSceneId'
  | 'gender'
  | 'orbColor'
  | 'detections'
  | 'items'
  | 'jailUsed'
  | 'wounded'
  | 'met'
  | 'path'
>;

/** Reconstruye el estado del motor a partir de lo guardado (las partidas anteriores a la v2 usan valores por defecto). */
function toState(session: SessionLike): GameState {
  return {
    sceneId: session.currentSceneId,
    detections: session.detections ?? 0,
    items: [...(session.items ?? [])],
    jailUsed: session.jailUsed ?? false,
    wounded: session.wounded ?? false,
    gender: session.gender ?? 'neutro',
    orbColor: session.orbColor ?? '',
    met: [...(session.met ?? [])],
    visited: [...session.path.map((step) => step.sceneId), session.currentSceneId],
    decisions: session.path.map((step) => ({
      sceneId: step.sceneId,
      choiceId: step.choiceId,
      timedOut: step.timedOut === true,
      ...(step.auto === true ? { auto: true as const } : {}),
    })),
  };
}

/** Foto del estado al entrar a una escena con punto de control (sin referencias al documento de Mongoose). */
function takeCheckpoint(
  state: GameState,
  choiceOrders: { sceneId: string; ids: string[] }[],
  pathLength: number,
  takenAt: Date,
) {
  return {
    sceneId: state.sceneId,
    detections: state.detections,
    items: [...state.items],
    jailUsed: state.jailUsed,
    wounded: state.wounded,
    met: [...state.met],
    choiceOrders: choiceOrders.map((order) => ({ sceneId: order.sceneId, ids: [...order.ids] })),
    pathLength,
    takenAt,
  };
}

/** Hay un punto de control al que volver: existe y su escena sigue en la historia de la partida. */
function checkpointIsUsable(checkpoint: GameSessionDoc['checkpoint'], story: Story): boolean {
  return (
    checkpoint !== undefined &&
    checkpoint !== null &&
    indexScenes(story).get(checkpoint.sceneId) !== undefined
  );
}

/** El orden guardado de las decisiones de la escena actual (las partidas anteriores no lo tienen). */
function orderOf(session: Pick<GameSessionDoc, 'currentSceneId' | 'choiceOrders'>) {
  return session.choiceOrders?.find((order) => order.sceneId === session.currentSceneId)?.ids;
}

/**
 * Juego (con estado). El servidor es la autoridad: entrega UNA escena a la vez, sin destinos ni requisitos, solo deja
 * elegir entre las decisiones disponibles de la escena actual y es quien lleva el reloj de las decisiones con
 * temporizador. El reloj no corre mientras la persona lee: arranca cuando la web avisa de que ya leyó la escena y vence
 * a `aviso + sonidos (si es una decisión por sonido) + segundos de la escena`. Cada partida fija la versión de la
 * historia con la que empezó.
 */
export function createGameService(deps: GameDeps) {
  const { progress, clock } = deps;
  const random = deps.random ?? cryptoRandomInt;
  const rng = () => random(1_000_000) / 1_000_000;

  async function storyOfSession(session: Pick<GameSessionDoc, 'storyId'>) {
    const doc = await GameStory.findById(session.storyId).lean();
    if (!doc) throw new AppError('NOT_FOUND', 'No encontramos ese juego');
    return { doc: doc as unknown as StoryLean, story: toStory(doc as unknown as StoryLean) };
  }

  /**
   * Orden NUEVO para las decisiones de una escena que se sirve por primera vez en la partida: las mezcla el servidor. Un
   * «Continuar» (o una sola decisión) no se mezcla.
   */
  function newOrder(story: Story, sceneId: string) {
    const choices = indexScenes(story).get(sceneId)?.choices ?? [];
    if (choices.length < 2) return undefined;
    return {
      sceneId,
      ids: shuffle(
        choices.map((choice) => choice.id),
        random,
      ),
    };
  }

  /**
   * Segundos para decidir en la escena de ese estado, si tiene límite. Nada si la escena no lo tiene, si ya no queda
   * nada que decidir contra reloj o si se juega «sin prisa».
   */
  function timerSecondsFor(story: Story, state: GameState, noTimeLimit: boolean) {
    const scene = indexScenes(story).get(state.sceneId);
    if (!scene || scene.timerSeconds === undefined || !isTimedScene(story, scene, state))
      return undefined;
    if (noTimeLimit && GAME_NO_RUSH_ENABLED) return undefined;
    return scene.timerSeconds;
  }

  /**
   * Finales distintos que la persona alcanzó en el juego del libro, entre sus partidas terminadas; las de prueba y las
   * reales se cuentan por separado. Se mira el libro y no la versión de la historia: recargarla no borra lo descubierto,
   * y un final que ya no exista no cuenta.
   */
  async function endingsDiscovered(session: GameSessionDoc, story: Story) {
    const keys = story.endings.map((ending) => ending.key);
    const found = await GameSession.distinct('endingKey', {
      userId: session.userId,
      bookId: session.bookId,
      isTest: session.isTest,
      status: { $in: ['completed', 'failed'] },
      endingKey: { $in: keys },
    });
    return { found: found.length, total: keys.length };
  }

  /** Informe de desempeño: se calcula del historial guardado; los nombres y mensajes salen de la historia. */
  async function buildReport(session: GameSessionDoc, story: Story): Promise<GameReport> {
    const scenes = indexScenes(story);
    const state = toState(session);
    const ending = story.endings.find((candidate) => candidate.key === session.endingKey);
    const kind = ending?.kind ?? (session.status === 'completed' ? 'completed' : 'failed');
    const text = (value: string) => resolveGenderText(value, state.gender);
    const maps = (story.items ?? []).filter((item) => item.kind === 'map');
    const cards = (story.items ?? []).filter((item) => item.kind !== 'map');
    const has = (id: string) => state.items.includes(id);
    const profileId = profileOf(state, { kind });
    const profile = story.profiles?.find((candidate) => candidate.id === profileId);
    const end = session.endedAt ?? session.startedAt;
    return {
      result: text(ending?.result ?? ending?.title ?? ''),
      durationSeconds: Math.max(
        0,
        Math.round((end.getTime() - session.startedAt.getTime()) / 1000),
      ),
      decisions: session.path.filter((step) => step.auto !== true).length,
      detections: state.visited.filter((id) => scenes.get(id)?.effects?.detection).length,
      ...(cards.length > 0
        ? { cards: cards.filter((item) => has(item.id)).map((item) => text(item.name)) }
        : {}),
      ...(maps.length > 0 ? { mapFound: maps.some((item) => has(item.id)) } : {}),
      met: state.met.map(text),
      wounded: state.wounded,
      ...(state.wounded && story.woundedLabel ? { woundedLabel: text(story.woundedLabel) } : {}),
      // «Pasó por la celda» incluye a quien terminó allí, sin haber salido.
      wentToJail:
        story.detection !== undefined && state.visited.includes(story.detection.jailSceneId),
      endingsDiscovered: await endingsDiscovered(session, story),
      ...(profile
        ? {
            profile: { id: profile.id, name: text(profile.name), message: text(profile.message) },
          }
        : {}),
      noTimeLimit: session.noTimeLimit === true,
      ending: {
        key: session.endingKey ?? '',
        kind,
        category: ending ? endingCategory(ending) : 'death',
      },
    };
  }

  function pendingTimerOf(story: Story, state: GameState, noTimeLimit: boolean) {
    const seconds = timerSecondsFor(story, state, noTimeLimit);
    return seconds === undefined ? {} : { pendingTimer: { seconds } };
  }

  async function respond(
    session: GameSessionDoc,
    title: string,
    story: Story,
    resolution?: { choiceLabel: string },
    checkpointReached?: boolean,
  ): Promise<GameSessionResponse> {
    const scene = indexScenes(story).get(session.currentSceneId);
    if (!scene) throw new AppError('INTERNAL', 'La escena actual no existe en la historia');
    const inProgress = session.status === 'in_progress';
    const view = toPublicScene(story, scene, toState(session), { choiceOrder: orderOf(session) });
    const ambience = ambienceOf(story, inProgress ? undefined : view.ending?.category);
    return {
      sessionId: session.id,
      bookId: session.bookId.toString(),
      title,
      status: session.status,
      attemptNumber: session.attemptNumber,
      isTest: session.isTest,
      scene: view,
      profile: {
        gender: session.gender ?? 'neutro',
        orbColor: session.orbColor ?? '',
        noTimeLimit: session.noTimeLimit === true,
      },
      ...(inProgress && session.deadlineAt && scene.timerSeconds !== undefined
        ? {
            timer: {
              seconds: scene.timerSeconds,
              deadlineAt: session.deadlineAt.toISOString(),
              serverNow: clock().toISOString(),
            },
          }
        : {}),
      ...(inProgress && !session.deadlineAt
        ? pendingTimerOf(story, toState(session), session.noTimeLimit === true)
        : {}),
      ...(resolution
        ? { resolution: { timedOut: true as const, choiceLabel: resolution.choiceLabel } }
        : {}),
      ...(!inProgress ? { report: await buildReport(session, story) } : {}),
      // Aviso transitorio: solo la respuesta de la acción que acaba de guardar el punto (nunca al recargar ni al volver).
      // Es un booleano sin id de escena ni cuenta de puntos: no revela nada del grafo.
      ...(checkpointReached === true && inProgress ? { checkpointReached: true as const } : {}),
      // Solo el aviso: la escena del punto de control nunca sale.
      ...(session.status === 'failed' && checkpointIsUsable(session.checkpoint, story)
        ? { checkpointAvailable: true as const }
        : {}),
      ...(ambience ? { ambience } : {}),
      ...(story.sounds && Object.keys(story.sounds).length > 0 ? { sounds: story.sounds } : {}),
    };
  }

  /** La partida debe ser de la persona (o, para el personal, una de prueba suya). Mismo 404 si no existe o es ajena. */
  async function ownSession(actor: Actor, sessionId: string): Promise<GameSessionDoc> {
    if (!Types.ObjectId.isValid(sessionId)) {
      throw new AppError('NOT_FOUND', 'No encontramos esa partida');
    }
    const session = await GameSession.findOne({ _id: sessionId, userId: actor.userId });
    if (!session) throw new AppError('NOT_FOUND', 'No encontramos esa partida');
    return session;
  }

  /**
   * Seguir una partida en curso exige, en CADA petición, lo mismo que empezarla: acceso al juego del libro y que la
   * partida sea del mismo tipo que la persona (quien deja de ser del equipo no sigue su partida de prueba). Una partida
   * terminada solo muestra lo que ya se vio.
   */
  async function assertCanContinue(actor: Actor, session: GameSessionDoc) {
    if (session.status !== 'in_progress') return;
    if (session.isTest !== isStaff(actor.role)) {
      throw new AppError('NOT_FOUND', 'No encontramos esa partida');
    }
    await progress.assertGameAccess(actor, session.bookId.toString());
  }

  /**
   * Guarda una transición de forma ATÓMICA: solo si la partida sigue en la misma revisión (un doble envío o una
   * resolución de tiempo simultánea no avanzan dos veces). Devuelve la partida nueva o `null` si otra petición ganó.
   */
  async function commit(
    session: GameSessionDoc,
    story: Story,
    result: Extract<Transition, { ok: true }>,
    now: Date,
  ): Promise<GameSessionDoc | null> {
    const status = result.ending
      ? result.ending.kind === 'completed'
        ? ('completed' as const)
        : ('failed' as const)
      : ('in_progress' as const);
    const rev = session.rev ?? 0;
    const seen = session.choiceOrders?.some((order) => order.sceneId === result.scene.id);
    const order = status === 'in_progress' && !seen ? newOrder(story, result.scene.id) : undefined;
    // Al entrar a una escena con punto de control se guarda el estado (con el orden de decisiones ya fijado).
    const checkpoint =
      status === 'in_progress' && result.scene.checkpoint === true
        ? takeCheckpoint(
            result.state,
            [
              ...(session.choiceOrders ?? []).map((o) => ({ sceneId: o.sceneId, ids: [...o.ids] })),
              ...(order ? [order] : []),
            ],
            (session.path?.length ?? 0) + 1,
            now,
          )
        : undefined;
    // La escena nueva empieza siempre sin vencimiento: su reloj espera el aviso de que se leyó.
    const unset = {
      deadlineAt: 1 as const,
      ...(result.ending && !session.isTest ? { expireAt: 1 as const } : {}),
    };
    return GameSession.findOneAndUpdate(
      {
        _id: session._id,
        status: 'in_progress',
        currentSceneId: session.currentSceneId,
        $or: [{ rev }, ...(rev === 0 ? [{ rev: { $exists: false } }] : [])],
      },
      {
        $set: {
          currentSceneId: result.scene.id,
          status,
          detections: result.state.detections,
          items: result.state.items,
          jailUsed: result.state.jailUsed,
          wounded: result.state.wounded,
          met: result.state.met,
          servedAt: now,
          ...(checkpoint ? { checkpoint } : {}),
          ...(result.ending ? { endingKey: result.ending.key, endedAt: now } : {}),
          // Una partida de PRUEBA que termina vence sola a los 30 días; una real conserva su historial.
          ...(result.ending && session.isTest
            ? { expireAt: addDays(now, TEST_DATA_TTL_DAYS) }
            : {}),
        },
        $inc: { rev: 1 },
        $push: {
          path: {
            sceneId: session.currentSceneId,
            choiceId: result.choiceId,
            at: now,
            ...(result.timedOut ? { timedOut: true } : {}),
            ...(result.state.decisions.at(-1)?.auto ? { auto: true } : {}),
          },
          ...(order ? { choiceOrders: order } : {}),
        },
        $unset: unset,
      },
      { returnDocument: 'after' },
    );
  }

  /** Etiqueta (ya con el género resuelto) de la decisión que se tomó, para mostrar qué eligió el azar. */
  function labelOf(story: Story, before: GameState, choiceId: string): string {
    const scene = indexScenes(story).get(before.sceneId);
    const choice = scene
      ? effectiveChoices(story, before, scene).find((c) => c.id === choiceId)
      : undefined;
    return resolveGenderText(choice?.label ?? '', before.gender);
  }

  async function finish(
    actor: Actor,
    session: GameSessionDoc,
    doc: StoryLean,
    story: Story,
    result: Extract<Transition, { ok: true }>,
    now: Date,
    resolution?: { choiceLabel: string },
  ): Promise<GameSessionResponse> {
    const updated = await commit(session, story, result, now);
    if (!updated) {
      // Otra petición ya avanzó la partida: se devuelve su estado actual (el doble envío es inofensivo).
      return respond(await ownSession(actor, session.id), doc.title, story);
    }
    if (updated.status === 'completed' && !session.isTest && result.ending) {
      await progress.recordGameCompletion({
        userId: actor.userId,
        bookId: session.bookId.toString(),
        storyId: session.storyId.toString(),
        sessionId: session.id,
        endingKey: result.ending.key,
        at: now,
      });
    }
    return respond(
      updated,
      doc.title,
      story,
      resolution,
      updated.status === 'in_progress' && result.scene.checkpoint === true,
    );
  }

  /** Resuelve el tiempo agotado de la partida (elige al azar entre lo disponible). */
  async function resolveTimeout(
    actor: Actor,
    session: GameSessionDoc,
    doc: StoryLean,
    story: Story,
    now: Date,
  ): Promise<GameSessionResponse> {
    const before = toState(session);
    const result = applyTimeout(story, before, rng);
    if (!result.ok) throw new AppError('CONFLICT', 'No se puede resolver el tiempo de esta escena');
    return finish(actor, session, doc, story, result, now, {
      choiceLabel: labelOf(story, before, result.choiceId),
    });
  }

  const expired = (session: GameSessionDoc, now: Date, graceMs: number) =>
    session.status === 'in_progress' &&
    session.deadlineAt !== undefined &&
    session.deadlineAt !== null &&
    now.getTime() > session.deadlineAt.getTime() + graceMs;

  return {
    /**
     * Inicia la partida del libro con el perfil elegido (o reanuda la que está en curso, sin cambiar su perfil). Exige
     * que el juego esté desbloqueado. El personal del sitio juega partidas de prueba que no cuentan.
     */
    async start(
      actor: Actor,
      bookId: string,
      profile?: GameStartRequest,
    ): Promise<GameSessionResponse> {
      if (!Types.ObjectId.isValid(bookId))
        throw new AppError('NOT_FOUND', 'No encontramos ese juego');
      const storyDoc = (await progress.assertGameAccess(actor, bookId)) as unknown as StoryLean;
      const story = toStory(storyDoc);
      const isTest = isStaff(actor.role);
      const chosen: GameStartRequest = profile ?? {
        gender: 'neutro',
        orbColor: '',
        noTimeLimit: false,
      };

      const open = await GameSession.findOne({
        userId: actor.userId,
        bookId,
        status: 'in_progress',
        isTest,
      });
      if (open && open.storyId.toString() === storyDoc._id.toString()) {
        // Reanudar: si el tiempo venció mientras no estaba, se resuelve ahora.
        const now = clock();
        if (expired(open, now, 0)) return resolveTimeout(actor, open, storyDoc, story, now);
        return respond(open, storyDoc.title, story);
      }
      if (open) {
        // La historia cambió de versión: la partida vieja se cierra y se empieza de nuevo.
        open.status = 'abandoned';
        open.endedAt = clock();
        open.set('expireAt', undefined);
        await open.save();
      }

      const attemptNumber =
        (await GameSession.countDocuments({ userId: actor.userId, bookId, isTest })) + 1;
      const now = clock();
      const noTimeLimit = GAME_NO_RUSH_ENABLED && chosen.noTimeLimit;
      const first = initialState(story, { gender: chosen.gender, orbColor: chosen.orbColor });
      const order = newOrder(story, story.startSceneId);
      const startScene = indexScenes(story).get(story.startSceneId);
      const checkpoint =
        startScene?.checkpoint === true
          ? takeCheckpoint(first, order ? [order] : [], 0, now)
          : undefined;
      try {
        const session = await GameSession.create({
          userId: actor.userId,
          bookId,
          storyId: storyDoc._id,
          storyVersion: storyDoc.version,
          attemptNumber,
          status: 'in_progress',
          currentSceneId: story.startSceneId,
          gender: chosen.gender,
          orbColor: chosen.orbColor,
          noTimeLimit,
          detections: first.detections,
          items: first.items,
          jailUsed: false,
          wounded: first.wounded,
          choiceOrders: order ? [order] : [],
          ...(checkpoint ? { checkpoint } : {}),
          met: first.met,
          servedAt: now,
          rev: 0,
          path: [],
          isTest,
          startedAt: now,
          expireAt: addDays(now, SESSION_TTL_DAYS),
        });
        return respond(session, storyDoc.title, story);
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        // Dos inicios simultáneos: gana el índice único y el segundo reanuda esa partida.
        const existing = await GameSession.findOne({
          userId: actor.userId,
          bookId,
          status: 'in_progress',
          isTest,
        });
        if (!existing) throw error;
        return respond(existing, storyDoc.title, story);
      }
    },

    /**
     * La partida en curso del libro, si hay (para reanudar sin crear otra). Mismo acceso que `start`. Si el tiempo de la
     * decisión venció mientras no estaba, se resuelve. Sin partida (o de una versión anterior de la historia): `null`.
     */
    async current(actor: Actor, bookId: string): Promise<GameCurrentResponse> {
      if (!Types.ObjectId.isValid(bookId))
        throw new AppError('NOT_FOUND', 'No encontramos ese juego');
      const storyDoc = (await progress.assertGameAccess(actor, bookId)) as unknown as StoryLean;
      const story = toStory(storyDoc);
      const open = await GameSession.findOne({
        userId: actor.userId,
        bookId,
        status: 'in_progress',
        isTest: isStaff(actor.role),
      });
      if (!open || open.storyId.toString() !== storyDoc._id.toString()) {
        return { session: null, intro: introOf(story) };
      }
      const now = clock();
      if (expired(open, now, 0)) {
        return { session: await resolveTimeout(actor, open, storyDoc, story, now) };
      }
      return { session: await respond(open, storyDoc.title, story) };
    },

    /** Escena actual (reanudar). Si el tiempo de la decisión venció mientras la pestaña estaba cerrada, se resuelve. */
    async get(actor: Actor, sessionId: string): Promise<GameSessionResponse> {
      const session = await ownSession(actor, sessionId);
      await assertCanContinue(actor, session);
      const { doc, story } = await storyOfSession(session);
      const now = clock();
      if (expired(session, now, 0)) return resolveTimeout(actor, session, doc, story, now);
      return respond(session, doc.title, story);
    },

    /**
     * La persona ya leyó la escena: arranca su reloj (vence a los segundos de la escena; en una decisión por sonido,
     * después de que suenen). Un aviso repetido no mueve el vencimiento, uno enviado desde una escena que ya pasó no
     * hace nada y en una escena sin límite tampoco. Se escribe de forma atómica: solo si sigue sin vencimiento.
     */
    async ready(actor: Actor, sessionId: string, sceneId: string): Promise<GameSessionResponse> {
      const session = await ownSession(actor, sessionId);
      if (session.status !== 'in_progress') {
        throw new AppError('CONFLICT', 'Esta partida ya terminó. Empieza una nueva.');
      }
      await assertCanContinue(actor, session);
      const { doc, story } = await storyOfSession(session);
      const now = clock();
      if (expired(session, now, 0)) return resolveTimeout(actor, session, doc, story, now);
      const state = toState(session);
      const seconds = timerSecondsFor(story, state, session.noTimeLimit === true);
      const scene = indexScenes(story).get(session.currentSceneId);
      if (sceneId !== session.currentSceneId || session.deadlineAt || !scene || !seconds) {
        return respond(session, doc.title, story);
      }
      const sounds = soundSequenceMs(toPublicScene(story, scene, state).choices);
      const rev = session.rev ?? 0;
      const armed = await GameSession.findOneAndUpdate(
        {
          _id: session._id,
          status: 'in_progress',
          currentSceneId: sceneId,
          deadlineAt: { $exists: false },
          $or: [{ rev }, ...(rev === 0 ? [{ rev: { $exists: false } }] : [])],
        },
        { $set: { deadlineAt: new Date(now.getTime() + sounds + seconds * 1000) } },
        { returnDocument: 'after' },
      );
      // Otro aviso (o una decisión) llegó antes: vale lo que quedó guardado.
      return respond(armed ?? (await ownSession(actor, sessionId)), doc.title, story);
    },

    /**
     * Aplica una decisión. 404 si la partida no es suya, 409 si ya terminó o si la escena tiene reloj y aún no arrancó
     * (primero hay que avisar de que se leyó), 400 si la decisión no es de la escena actual o está bloqueada. Si el tiempo ya venció (más la tolerancia de red), la decisión se ignora y se resuelve como
     * tiempo agotado. La actualización está condicionada a la revisión: un doble envío no avanza dos veces.
     */
    async choose(
      actor: Actor,
      sessionId: string,
      choiceId: string,
      sceneId: string,
    ): Promise<GameSessionResponse> {
      const session = await ownSession(actor, sessionId);
      if (session.status !== 'in_progress') {
        throw new AppError('CONFLICT', 'Esta partida ya terminó. Empieza una nueva.');
      }
      await assertCanContinue(actor, session);
      const { doc, story } = await storyOfSession(session);
      const now = clock();
      if (expired(session, now, TIMER_NETWORK_TOLERANCE_MS)) {
        return resolveTimeout(actor, session, doc, story, now);
      }
      // Enviada desde una escena que ya pasó (otra pestaña, un reintento tardío): se devuelve la actual, sin aplicarla.
      if (sceneId !== session.currentSceneId) {
        return respond(session, doc.title, story);
      }
      const state = toState(session);
      // Con reloj sin arrancar no hay decisión: si no, saltarse el aviso sería decidir sin límite de tiempo.
      if (
        !session.deadlineAt &&
        timerSecondsFor(story, state, session.noTimeLimit === true) !== undefined
      ) {
        throw new AppError(
          'CONFLICT',
          'El reloj de esta decisión aún no empieza: abre las opciones antes de elegir',
        );
      }
      const result = applyChoice(story, state, choiceId);
      if (!result.ok) {
        throw new AppError(
          'VALIDATION',
          result.reason === 'LOCKED'
            ? 'Esa decisión todavía no está disponible'
            : 'Esa decisión no corresponde a la escena actual',
        );
      }
      return finish(actor, session, doc, story, result, now);
    },

    /**
     * El cliente avisa que se acabó el tiempo. El servidor lo comprueba con SU reloj (con un pequeño margen): si todavía
     * no venció, 409; si venció, elige al azar entre las decisiones disponibles y lo registra como tiempo agotado.
     */
    async timeout(actor: Actor, sessionId: string): Promise<GameSessionResponse> {
      const session = await ownSession(actor, sessionId);
      if (session.status !== 'in_progress') {
        throw new AppError('CONFLICT', 'Esta partida ya terminó. Empieza una nueva.');
      }
      await assertCanContinue(actor, session);
      const { doc, story } = await storyOfSession(session);
      const now = clock();
      if (!expired(session, now, -TIMEOUT_EARLY_MS)) {
        throw new AppError('CONFLICT', 'Todavía no se acaba el tiempo de esta decisión');
      }
      return resolveTimeout(actor, session, doc, story, now);
    },

    /**
     * Reiniciar el juego: la partida EN CURSO se cierra como «abandonada» (no cuenta como final) y la web empieza otra con
     * `start`. Una partida que ya terminó no se toca (409: desde un final basta con empezar una nueva). Se repite sin daño:
     * abandonar una ya abandonada responde igual. La actualización está condicionada al estado: no pisa un final que llegó
     * justo antes.
     */
    async abandon(actor: Actor, sessionId: string): Promise<GameAbandonResponse> {
      const session = await ownSession(actor, sessionId);
      if (session.status === 'abandoned') {
        return { sessionId: session.id, status: 'abandoned' };
      }
      if (session.status !== 'in_progress') {
        throw new AppError('CONFLICT', 'Esta partida ya terminó. Empieza una nueva.');
      }
      await assertCanContinue(actor, session);
      const now = clock();
      const closed = await GameSession.findOneAndUpdate(
        { _id: session._id, status: 'in_progress' },
        {
          $set: { status: 'abandoned', endedAt: now },
          $inc: { rev: 1 },
          $unset: { deadlineAt: 1 as const, expireAt: 1 as const },
        },
        { returnDocument: 'after' },
      );
      if (!closed) {
        // Otra petición la terminó antes: se informa lo que quedó.
        const current = await ownSession(actor, sessionId);
        if (current.status === 'abandoned') return { sessionId: current.id, status: 'abandoned' };
        throw new AppError('CONFLICT', 'Esta partida ya terminó. Empieza una nueva.');
      }
      return { sessionId: closed.id, status: 'abandoned' };
    },

    /**
     * Volver al último punto de control tras un final fallido. La partida terminada se queda tal cual (su final y su
     * duración siguen contando) y el servidor abre OTRA, copiada del punto de control. Exige que la partida sea de la
     * persona y esté perdida (`failed`), que exista el punto de control y que la historia siga siendo la misma versión;
     * si no, 409. De una partida nace como mucho una retomada: repetir la petición devuelve la que ya se abrió.
     */
    async restoreCheckpoint(actor: Actor, sessionId: string): Promise<GameSessionResponse> {
      const session = await ownSession(actor, sessionId);
      if (session.isTest !== isStaff(actor.role)) {
        throw new AppError('NOT_FOUND', 'No encontramos esa partida');
      }
      const storyDoc = (await progress.assertGameAccess(
        actor,
        session.bookId.toString(),
      )) as unknown as StoryLean;
      const story = toStory(storyDoc);
      const title = storyDoc.title;

      // Doble clic o petición repetida: la partida ya retomada.
      const already = await GameSession.findOne({ resumedFromId: session._id });
      if (already) {
        if (already.status === 'in_progress') return respond(already, title, story);
        throw new AppError('CONFLICT', 'Esa partida ya se retomó. Empieza una nueva.');
      }
      if (session.status !== 'failed') {
        throw new AppError('CONFLICT', 'Solo se puede volver al punto de control tras perder.');
      }
      if (session.storyId.toString() !== storyDoc._id.toString()) {
        throw new AppError('CONFLICT', 'El juego cambió de versión. Empieza una nueva partida.');
      }
      const saved = session.checkpoint;
      if (!saved || !checkpointIsUsable(saved, story)) {
        throw new AppError('CONFLICT', 'Esta partida no tiene un punto de control.');
      }

      const now = clock();
      const attemptNumber =
        (await GameSession.countDocuments({
          userId: actor.userId,
          bookId: session.bookId,
          isTest: session.isTest,
        })) + 1;
      try {
        const restored = await GameSession.create({
          userId: actor.userId,
          bookId: session.bookId,
          storyId: session.storyId,
          storyVersion: session.storyVersion,
          attemptNumber,
          status: 'in_progress',
          currentSceneId: saved.sceneId,
          gender: session.gender,
          orbColor: session.orbColor,
          noTimeLimit: session.noTimeLimit,
          detections: saved.detections,
          items: [...saved.items],
          jailUsed: saved.jailUsed,
          wounded: saved.wounded,
          met: [...saved.met],
          choiceOrders: saved.choiceOrders.map((order) => ({
            sceneId: order.sceneId,
            ids: [...order.ids],
          })),
          // El camino hasta ese momento (las variantes por escena de origen lo necesitan); el reloj espera el aviso de lectura.
          path: session.path.slice(0, saved.pathLength).map((step) => ({
            sceneId: step.sceneId,
            choiceId: step.choiceId,
            at: step.at,
            ...(step.timedOut ? { timedOut: true } : {}),
            ...(step.auto ? { auto: true } : {}),
          })),
          // Se conserva el mismo punto de control: si vuelve a perder, puede volver otra vez.
          checkpoint: {
            sceneId: saved.sceneId,
            detections: saved.detections,
            items: [...saved.items],
            jailUsed: saved.jailUsed,
            wounded: saved.wounded,
            met: [...saved.met],
            choiceOrders: saved.choiceOrders.map((order) => ({
              sceneId: order.sceneId,
              ids: [...order.ids],
            })),
            pathLength: saved.pathLength,
            takenAt: saved.takenAt,
          },
          resumedFromId: session._id,
          servedAt: now,
          rev: 0,
          isTest: session.isTest,
          // El tiempo total del informe no se reinicia: hereda el comienzo de la partida cerrada.
          startedAt: session.startedAt,
          expireAt: addDays(now, SESSION_TTL_DAYS),
        });
        return respond(restored, title, story);
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        // Otra petición ganó (índice único): o ya abrió la retomada, o hay otra partida en curso.
        const winner = await GameSession.findOne({ resumedFromId: session._id });
        if (winner && winner.status === 'in_progress') return respond(winner, title, story);
        throw new AppError('CONFLICT', 'Ya tienes una partida en curso.');
      }
    },

    /** Panel (solo lectura): historias cargadas por libro. */
    async listStories(bookId?: string): Promise<AdminGameStoriesResponse> {
      const stories = await GameStory.find(bookId ? { bookId } : {})
        .sort({ bookId: 1, version: -1 })
        .lean();
      return {
        stories: stories.map((story) => ({
          id: story._id.toString(),
          bookId: story.bookId.toString(),
          version: story.version,
          status: story.status,
          title: story.title,
          sceneCount: Array.isArray(story.scenes) ? story.scenes.length : 0,
          endingCount: Array.isArray(story.endings) ? story.endings.length : 0,
          sourceHash: story.sourceHash,
        })),
      };
    },
  };
}

export type GameService = ReturnType<typeof createGameService>;
