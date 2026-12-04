import type { AccessTargetKind, ProgressResponse, Role } from '@libro/shared';
import { Types } from 'mongoose';
import { AppError } from '../lib/errors.js';
import { isDuplicateKey } from '../lib/mongoErrors.js';
import { Book } from '../models/Book.js';
import { GameSession } from '../models/GameSession.js';
import { GameStory } from '../models/GameStory.js';
import { Quiz } from '../models/Quiz.js';
import { QuizAttempt } from '../models/QuizAttempt.js';
import { QuizVersion } from '../models/QuizVersion.js';
import { UserProgress } from '../models/UserProgress.js';

export interface Actor {
  userId: string;
  role: Role;
}

/** EDITOR y ADMIN pueden probarlo todo (sus intentos son de prueba y no cuentan). */
export function isStaff(role: Role): boolean {
  return role !== 'USER';
}

export interface ProgressDeps {
  /**
   * Exige además que la experiencia se haya desbloqueado escaneando su QR (fase 8).
   * Hasta entonces va apagado y solo rigen los prerrequisitos de progresión.
   */
  requireQrUnlock: boolean;
}

const NOT_UNLOCKED_MESSAGE = 'Aún no puedes acceder a este contenido';

/**
 * Libros que el EQUIPO puede recorrer en modo prueba: publicados, «próximamente» y borradores. Nunca los archivados
 * (archivar = retirar). Los lectores y visitantes no cambian: solo los publicados.
 */
export function testBookVisible(status: string | undefined): boolean {
  return status === 'published' || status === 'upcoming' || status === 'draft';
}

/**
 * Progresión y acceso: quizzes publicados del libro en orden, el juego
 * siempre al final. Una experiencia se abre cuando todas las anteriores están completadas (y, desde la
 * fase 8, cuando su QR se canjeó). Es la única autoridad: el cliente nunca decide.
 */
export function createProgressService(deps: ProgressDeps) {
  /** Quizzes publicados anteriores a `order` que aún no completó. */
  async function pendingPrerequisites(
    bookId: Types.ObjectId,
    order: number,
    completed: ReadonlySet<string>,
  ): Promise<number> {
    const earlier = await Quiz.find({ bookId, status: 'published', order: { $lt: order } })
      .select('_id')
      .lean();
    return earlier.filter((quiz) => !completed.has(quiz._id.toString())).length;
  }

  /**
   * Comprueba que `actor` puede abrir el quiz. Lanza 404 si no existe o no está publicado (para lectores
   * también si su libro no lo está) y 403 `NOT_UNLOCKED` —sin contenido— si falta un prerrequisito.
   */
  async function assertQuizAccess(actor: Actor, quizId: string): Promise<void> {
    const quiz = await Quiz.findById(quizId).select('bookId order status currentVersion').lean();
    if (!quiz || quiz.status !== 'published' || quiz.currentVersion < 1) {
      throw new AppError('NOT_FOUND', 'No encontramos ese quiz');
    }
    const book = await Book.findById(quiz.bookId).select('status').lean();
    if (isStaff(actor.role)) {
      // Modo prueba: sin orden ni QR, y también en libros sin publicar (nunca archivados).
      if (!testBookVisible(book?.status))
        throw new AppError('NOT_FOUND', 'No encontramos ese quiz');
      return;
    }
    if (book?.status !== 'published') throw new AppError('NOT_FOUND', 'No encontramos ese quiz');

    const progress = await UserProgress.findOne({ userId: actor.userId, bookId: quiz.bookId })
      .select('completed unlocked')
      .lean();
    const completed = new Set(
      (progress?.completed ?? []).filter((c) => c.kind === 'quiz').map((c) => c.refId.toString()),
    );
    if (await pendingPrerequisites(quiz.bookId, quiz.order, completed)) {
      throw new AppError('NOT_UNLOCKED', NOT_UNLOCKED_MESSAGE);
    }
    if (deps.requireQrUnlock) {
      const unlocked = (progress?.unlocked ?? []).some(
        (u) => u.kind === 'quiz' && u.refId.toString() === quizId,
      );
      if (!unlocked) throw new AppError('NOT_UNLOCKED', NOT_UNLOCKED_MESSAGE);
    }
  }

  /**
   * Acceso a una prueba del BORRADOR de un quiz (solo equipo): el quiz existe y no está archivado y su libro no es un
   * libro archivado. No exige que el quiz esté publicado (puede no tener ninguna versión) ni orden ni QR.
   */
  async function assertDraftTestAccess(actor: Actor, quizId: string): Promise<void> {
    if (!isStaff(actor.role)) throw new AppError('NOT_FOUND', 'No encontramos ese quiz');
    const quiz = await Quiz.findById(quizId).select('bookId status').lean();
    if (!quiz || quiz.status === 'archived')
      throw new AppError('NOT_FOUND', 'No encontramos ese quiz');
    const book = await Book.findById(quiz.bookId).select('status').lean();
    if (!testBookVisible(book?.status)) throw new AppError('NOT_FOUND', 'No encontramos ese quiz');
  }

  /**
   * Comprueba que `actor` puede jugar la historia publicada del libro: se abre cuando todos los quizzes publicados están
   * completados y, con QR, cuando el código del juego se canjeó. El personal del sitio siempre (partida de prueba).
   * 404 si no hay historia publicada; 403 `NOT_UNLOCKED` sin contenido si falta algo.
   */
  async function assertGameAccess(actor: Actor, bookId: string) {
    const story = await GameStory.findOne({ bookId, status: 'published' }).lean();
    if (!story) throw new AppError('NOT_FOUND', 'No encontramos ese juego');
    const book = await Book.findById(bookId).select('status').lean();
    if (isStaff(actor.role)) {
      if (!testBookVisible(book?.status))
        throw new AppError('NOT_FOUND', 'No encontramos ese juego');
      return story;
    }
    if (book?.status !== 'published') throw new AppError('NOT_FOUND', 'No encontramos ese juego');

    const [progress, published] = await Promise.all([
      UserProgress.findOne({ userId: actor.userId, bookId }).select('completed unlocked').lean(),
      Quiz.find({ bookId, status: 'published', currentVersion: { $gte: 1 } })
        .select('_id')
        .lean(),
    ]);
    const done = new Set(
      (progress?.completed ?? []).filter((c) => c.kind === 'quiz').map((c) => c.refId.toString()),
    );
    if (!published.every((quiz) => done.has(quiz._id.toString()))) {
      throw new AppError('NOT_UNLOCKED', NOT_UNLOCKED_MESSAGE);
    }
    if (deps.requireQrUnlock) {
      // El desbloqueo del juego es del libro (este documento ya es de ese libro): vale para cualquier versión.
      const unlocked = (progress?.unlocked ?? []).some((u) => u.kind === 'game');
      if (!unlocked) throw new AppError('NOT_UNLOCKED', NOT_UNLOCKED_MESSAGE);
    }
    return story;
  }

  /**
   * Qué libros publicados tiene «abiertos» la persona: canjeó algún QR del libro (el de su primer quiz o el del juego)
   * o ya completó algo. El personal del sitio los tiene todos abiertos, y sin exigencia de QR no hay nada que canjear.
   * Solo ids: ningún contenido.
   */
  async function openedBooks(actor: Actor, bookIds: string[]): Promise<Set<string>> {
    // El equipo (modo prueba) los tiene todos abiertos, publicados o no.
    if (isStaff(actor.role) || !deps.requireQrUnlock) return new Set(bookIds);
    if (bookIds.length === 0) return new Set();
    const progress = await UserProgress.find({ userId: actor.userId, bookId: { $in: bookIds } })
      .select('bookId completed unlocked')
      .lean();
    return new Set(
      progress
        // Abrir una carta no abre el libro: solo cuentan los QR de quizzes y del juego.
        .filter(
          (doc) =>
            (doc.unlocked ?? []).some((entry) => entry.kind !== 'card') ||
            (doc.completed ?? []).length > 0,
        )
        .map((doc) => doc.bookId.toString()),
    );
  }

  /** Estado de cada quiz del libro para el dashboard (solo nombres y orden: nada de contenido). */
  async function getProgress(actor: Actor, bookId: string): Promise<ProgressResponse> {
    const { userId } = actor;
    // Para el equipo (modo prueba) todo se lee de SUS intentos de prueba (`isTest`) y nada de `UserProgress`; para los
    // lectores, de su avance real (`isTest: false`). Nadie ve los datos del otro.
    const test = isStaff(actor.role);
    const book = await Book.findById(bookId).select('status').lean();
    if (test ? !testBookVisible(book?.status) : book?.status !== 'published') {
      throw new AppError('NOT_FOUND', 'No encontramos ese libro');
    }

    const [quizzes, progress, open] = await Promise.all([
      Quiz.find({ bookId, status: 'published', currentVersion: { $gte: 1 } })
        .sort({ order: 1 })
        .select('title order currentVersion')
        .lean(),
      UserProgress.findOne({ userId, bookId }).lean(),
      QuizAttempt.find({
        userId,
        bookId,
        status: 'in_progress',
        isTest: test,
        // Una prueba del borrador no es el avance del hilo (que es de lo publicado).
        draftSnapshot: { $exists: false },
      })
        .select('quizId')
        .lean(),
    ]);
    // Equipo: los quizzes con una prueba terminada cuentan como «completados» (para que el hilo avance al probarlo).
    const testDone = test
      ? new Set(
          (
            await QuizAttempt.distinct('quizId', {
              userId,
              bookId,
              status: 'completed',
              isTest: true,
              draftSnapshot: { $exists: false },
            })
          ).map(String),
        )
      : null;
    const versions =
      quizzes.length === 0
        ? []
        : await QuizVersion.find({
            $or: quizzes.map((quiz) => ({ quizId: quiz._id, version: quiz.currentVersion })),
          })
            .select('quizId settings')
            .lean();
    const retake = new Map(
      versions.map((v) => [
        v.quizId.toString(),
        (v.settings as { allowRetake?: boolean }).allowRetake !== false,
      ]),
    );
    const completed =
      testDone ??
      new Set(
        (progress?.completed ?? []).filter((c) => c.kind === 'quiz').map((c) => c.refId.toString()),
      );
    const unlocked = new Set(
      (progress?.unlocked ?? []).filter((u) => u.kind === 'quiz').map((u) => u.refId.toString()),
    );
    const inProgress = new Set(open.map((attempt) => attempt.quizId.toString()));

    let previousDone = true;
    let waitingFor: string | undefined; // el primer quiz del orden que aún no se completó
    const experiences = quizzes.map((quiz) => {
      const id = quiz._id.toString();
      const done = completed.has(id);
      // Equipo: todo disponible, sin orden ni QR.
      const reachable = test || (previousDone && (!deps.requireQrUnlock || unlocked.has(id)));
      const status = done
        ? ('completed' as const)
        : reachable
          ? ('available' as const)
          : ('locked' as const);
      // Por orden: falta completar uno anterior (se nombra). Si el orden está al día, lo que falta es el QR del libro.
      const lockedBy =
        status === 'locked'
          ? !previousDone && waitingFor !== undefined
            ? { reason: 'order' as const, waitingFor }
            : { reason: 'qr' as const }
          : undefined;
      if (!done && waitingFor === undefined) waitingFor = quiz.title;
      previousDone = previousDone && done;
      return {
        kind: 'quiz' as const,
        id,
        title: quiz.title,
        order: quiz.order,
        status,
        ...(lockedBy ? { lockedBy } : {}),
        inProgress: inProgress.has(id),
        // El equipo repite cualquier quiz (aunque sea «de una sola vez»): es una prueba y no cuenta.
        allowRetake: test || (retake.get(id) ?? true),
      };
    });
    // El juego, si el libro tiene historia publicada, va siempre al final.
    const story = await GameStory.findOne({ bookId, status: 'published' }).select('title').lean();
    if (story) {
      const id = story._id.toString();
      const done = test
        ? Boolean(await GameSession.exists({ userId, bookId, status: 'completed', isTest: true }))
        : // Completado y desbloqueo valen para cualquier versión de la historia del libro.
          (progress?.completed ?? []).some((c) => c.kind === 'game');
      const reachable =
        test ||
        (previousDone &&
          (!deps.requireQrUnlock || (progress?.unlocked ?? []).some((u) => u.kind === 'game')));
      const open = await GameSession.exists({
        userId,
        bookId,
        status: 'in_progress',
        isTest: test,
      });
      const lockedBy =
        done || reachable
          ? undefined
          : !previousDone && waitingFor !== undefined
            ? { reason: 'order' as const, waitingFor }
            : { reason: 'qr' as const };
      experiences.push({
        kind: 'game' as never,
        id,
        title: story.title,
        order: (experiences[experiences.length - 1]?.order ?? 0) + 1,
        status: done ? 'completed' : reachable ? 'available' : 'locked',
        ...(lockedBy ? { lockedBy } : {}),
        inProgress: Boolean(open),
        allowRetake: true,
      } as (typeof experiences)[number]);
    }
    return {
      bookId,
      experiences,
      bookCompleted: test
        ? experiences.length > 0 && experiences.every((e) => e.status === 'completed')
        : Boolean(progress?.bookCompletedAt),
    };
  }

  /**
   * Registra, de forma atómica, que el quiz quedó completado (los intentos de prueba nunca llegan aquí).
   * La primera vez agrega la entrada (`firstCompletedAt`); las siguientes solo actualizan el resultado vigente.
   */
  async function recordQuizCompletion(input: {
    userId: string;
    bookId: string;
    quizId: string;
    attemptId: string;
    resultKey: string;
    at: Date;
  }): Promise<void> {
    const entry = { kind: 'quiz', refId: new Types.ObjectId(input.quizId) };
    const updateCurrent = () =>
      UserProgress.updateOne(
        { userId: input.userId, bookId: input.bookId, completed: { $elemMatch: entry } },
        {
          $set: {
            'completed.$.currentAttemptId': new Types.ObjectId(input.attemptId),
            'completed.$.currentResultKey': input.resultKey,
          },
        },
      );

    if ((await updateCurrent()).matchedCount > 0) {
      await completeBookIfDone(input.userId, input.bookId, input.at);
      return;
    }
    try {
      await UserProgress.updateOne(
        { userId: input.userId, bookId: input.bookId, completed: { $not: { $elemMatch: entry } } },
        {
          $push: {
            completed: {
              ...entry,
              firstCompletedAt: input.at,
              currentAttemptId: new Types.ObjectId(input.attemptId),
              currentResultKey: input.resultKey,
            },
          },
        },
        { upsert: true },
      );
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      // El documento ya existía con la entrada (otra petición se adelantó): solo actualizar.
      await updateCurrent();
    }
    await completeBookIfDone(input.userId, input.bookId, input.at);
  }

  /**
   * Registra, de forma atómica, que el juego quedó completado (las partidas de prueba nunca llegan aquí). La primera vez
   * agrega la entrada; las siguientes solo actualizan la partida vigente. Puede cerrar el libro.
   */
  async function recordGameCompletion(input: {
    userId: string;
    bookId: string;
    storyId: string;
    sessionId: string;
    endingKey: string;
    at: Date;
  }): Promise<void> {
    const entry = { kind: 'game', refId: new Types.ObjectId(input.storyId) };
    const updateCurrent = () =>
      UserProgress.updateOne(
        { userId: input.userId, bookId: input.bookId, completed: { $elemMatch: entry } },
        {
          $set: {
            'completed.$.currentAttemptId': new Types.ObjectId(input.sessionId),
            'completed.$.currentResultKey': input.endingKey,
          },
        },
      );
    if ((await updateCurrent()).matchedCount === 0) {
      try {
        await UserProgress.updateOne(
          {
            userId: input.userId,
            bookId: input.bookId,
            completed: { $not: { $elemMatch: entry } },
          },
          {
            $push: {
              completed: {
                ...entry,
                firstCompletedAt: input.at,
                currentAttemptId: new Types.ObjectId(input.sessionId),
                currentResultKey: input.endingKey,
              },
            },
          },
          { upsert: true },
        );
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        await updateCurrent();
      }
    }
    await completeBookIfDone(input.userId, input.bookId, input.at);
  }

  /**
   * ¿Debe el juego estar completado para cerrar el libro? Sí cuando el libro tiene una historia publicada.
   */
  async function gameRequired(bookId: string): Promise<boolean> {
    return Boolean(await GameStory.exists({ bookId, status: 'published' }));
  }

  /**
   * Fija `bookCompletedAt` UNA sola vez (filtro atómico) cuando la persona completó todos los quizzes publicados del
   * libro (y el juego, si lo hay). No se revierte si luego se agrega otro quiz: quien ya abrió los extras los conserva.
   */
  async function completeBookIfDone(userId: string, bookId: string, at: Date): Promise<boolean> {
    const needsGame = await gameRequired(bookId);
    const [published, progress] = await Promise.all([
      Quiz.find({ bookId, status: 'published', currentVersion: { $gte: 1 } })
        .select('_id')
        .lean(),
      UserProgress.findOne({ userId, bookId }).select('completed bookCompletedAt').lean(),
    ]);
    if (!progress || progress.bookCompletedAt) return false;
    if (published.length === 0 && !needsGame) return false;
    const done = new Set(
      progress.completed.filter((c) => c.kind === 'quiz').map((c) => c.refId.toString()),
    );
    if (!published.every((quiz) => done.has(quiz._id.toString()))) return false;
    if (needsGame && !progress.completed.some((c) => c.kind === 'game')) return false;
    const result = await UserProgress.updateOne(
      { userId, bookId, bookCompletedAt: { $exists: false } },
      { $set: { bookCompletedAt: at } },
    );
    return result.modifiedCount > 0;
  }

  /** `true` si la persona ya completó el libro (todos los quizzes publicados y, si lo hay, el juego). */
  async function isBookCompleted(userId: string, bookId: string): Promise<boolean> {
    const progress = await UserProgress.findOne({ userId, bookId })
      .select('bookCompletedAt')
      .lean();
    return Boolean(progress?.bookCompletedAt);
  }

  /** Guard de los extras: 403 `NOT_UNLOCKED` sin contenido si el libro aún no está completo. */
  async function assertBookCompleted(userId: string, bookId: string): Promise<void> {
    if (!(await isBookCompleted(userId, bookId))) {
      throw new AppError('NOT_UNLOCKED', NOT_UNLOCKED_MESSAGE);
    }
  }

  /**
   * Registra el desbloqueo de una experiencia por QR (idempotente y atómico). Devuelve `true` si fue la primera vez.
   */
  async function unlock(input: {
    userId: string;
    bookId: string;
    kind: AccessTargetKind;
    refId: string;
    accessTokenId: string;
    at: Date;
  }): Promise<boolean> {
    const entry = { kind: input.kind, refId: new Types.ObjectId(input.refId) };
    // El juego se desbloquea una vez por libro, sea cual sea la versión de la historia que se guarde en `refId`.
    const already = input.kind === 'game' ? { kind: 'game' } : entry;
    try {
      const result = await UserProgress.updateOne(
        { userId: input.userId, bookId: input.bookId, unlocked: { $not: { $elemMatch: already } } },
        {
          $push: {
            unlocked: {
              ...entry,
              accessTokenId: new Types.ObjectId(input.accessTokenId),
              at: input.at,
            },
          },
        },
        { upsert: true },
      );
      return result.modifiedCount > 0 || result.upsertedCount > 0;
    } catch (error) {
      if (isDuplicateKey(error)) return false; // ya existía el documento con este desbloqueo
      throw error;
    }
  }

  return {
    assertDraftTestAccess,
    assertQuizAccess,
    assertGameAccess,
    getProgress,
    openedBooks,
    recordQuizCompletion,
    recordGameCompletion,
    unlock,
    isBookCompleted,
    assertBookCompleted,
  };
}

export type ProgressService = ReturnType<typeof createProgressService>;
