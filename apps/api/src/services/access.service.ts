import type {
  AccessTargetKind,
  AccessTokenResponse,
  CreateAccessTokenRequest,
  RedeemAccessResponse,
  ResolveAccessResponse,
  Role,
} from '@libro/shared';
import { Types } from 'mongoose';
import { buildAccessToken, hashAccessToken, parseAccessToken } from '../lib/accessToken.js';
import type { Clock } from '../lib/clock.js';
import { AppError } from '../lib/errors.js';
import { isDuplicateKey } from '../lib/mongoErrors.js';
import { qrPdf, qrSvg } from '../lib/qr.js';
import { AccessToken } from '../models/AccessToken.js';
import { Book } from '../models/Book.js';
import { Card } from '../models/Card.js';
import { GameStory } from '../models/GameStory.js';
import { Quiz } from '../models/Quiz.js';
import { isStaff, type Actor, type ProgressService } from './progress.service.js';

export interface AccessDeps {
  /** `ACCESS_TOKEN_SECRET`: firma los tokens. Respaldarlo; si se pierde, los QR impresos dejan de servir. */
  secret: string;
  /** URL pública del sitio: el QR apunta a `<appUrl>/u/<token>`. */
  appUrl: string;
  clock: Clock;
  progress: ProgressService;
}

type TokenLean = NonNullable<Awaited<ReturnType<typeof findLean>>>;

/** El destino siempre existe (es obligatorio en el esquema); esto solo le da forma no nula al tipo. */
function targetOf(token: { target?: { kind: AccessTargetKind; refId: Types.ObjectId } | null }) {
  if (!token.target) throw new AppError('INTERNAL', 'El código no tiene destino');
  return token.target;
}

async function findLean(id: string) {
  return AccessToken.findById(id).lean();
}

function toResponse(token: TokenLean): AccessTokenResponse {
  return {
    id: token._id.toString(),
    bookId: token.bookId.toString(),
    target: { kind: targetOf(token).kind, refId: targetOf(token).refId.toString() },
    label: token.label,
    status: token.status,
    redeemCount: token.redeemCount,
    ...(token.lastRedeemedAt ? { lastRedeemedAt: token.lastRedeemedAt.toISOString() } : {}),
    ...(token.revokedAt ? { revokedAt: token.revokedAt.toISOString() } : {}),
    ...(token.revokedReason ? { revokedReason: token.revokedReason } : {}),
    ...(token.replacedBy ? { replacedBy: token.replacedBy.toString() } : {}),
    createdAt: token.createdAt.toISOString(),
  };
}

/**
 * QR de desbloqueo. Un QR activo por quiz, igual en todos los ejemplares, sin caducidad y
 * revocable. El token es `id + HMAC`; en la BD solo está su hash. Un código inválido, revocado o de algo despublicado
 * se comporta SIEMPRE igual (`null` → mensaje genérico), para no revelar qué existe.
 */
export function createAccessService(deps: AccessDeps) {
  const { secret, appUrl, clock, progress } = deps;

  async function mustFind(id: string): Promise<TokenLean> {
    const token = await findLean(id);
    if (!token) throw new AppError('NOT_FOUND', 'No encontramos ese código');
    return token;
  }

  /** Crea el documento con su token (el id se genera antes para poder firmarlo). */
  async function insert(
    target: { kind: AccessTargetKind; refId: string },
    bookId: Types.ObjectId,
    label: string,
    actor: Actor,
  ) {
    const id = new Types.ObjectId();
    const token = buildAccessToken(id.toString(), secret);
    try {
      await AccessToken.create({
        _id: id,
        bookId,
        target,
        tokenHash: hashAccessToken(token),
        label,
        createdBy: actor.userId,
      });
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new AppError(
          'CONFLICT',
          'Ya hay un código activo para esta experiencia. Revócalo o rótalo.',
        );
      }
      throw error;
    }
    return id;
  }

  async function labelFor(quizId: string) {
    const quiz = await Quiz.findById(quizId).select('bookId order title').lean();
    if (!quiz) throw new AppError('NOT_FOUND', 'No encontramos ese quiz');
    const book = await Book.findById(quiz.bookId).select('title').lean();
    return { quiz, label: `${book?.title ?? 'Libro'} — Quiz ${quiz.order}: ${quiz.title}` };
  }

  async function create(
    actor: Actor,
    request: CreateAccessTokenRequest,
  ): Promise<AccessTokenResponse> {
    if (request.kind === 'card') {
      const card = await Card.findById(request.refId).select('bookId title').lean();
      if (!card) throw new AppError('NOT_FOUND', 'No encontramos esa carta');
      const book = await Book.findById(card.bookId).select('title').lean();
      const id = await insert(
        { kind: 'card', refId: request.refId },
        card.bookId,
        // Sin la palabra «carta»: la autora le pone el nombre que quiera a la sección y la etiqueta quedaría vieja.
        `${book?.title ?? 'Libro'} — ${card.title}`,
        actor,
      );
      return toResponse(await mustFind(id.toString()));
    }
    if (request.kind === 'game') {
      const story = await GameStory.findById(request.refId).select('bookId title').lean();
      if (!story) throw new AppError('NOT_FOUND', 'No encontramos ese juego');
      // El código del juego es del libro (abre la versión publicada de cada momento): uno activo por libro, aunque se
      // pida con el id de otra versión de la historia.
      const taken = await AccessToken.exists({
        bookId: story.bookId,
        'target.kind': 'game',
        status: 'active',
      });
      if (taken) {
        throw new AppError(
          'CONFLICT',
          'Ya hay un código activo para esta experiencia. Revócalo o rótalo.',
        );
      }
      const book = await Book.findById(story.bookId).select('title').lean();
      const id = await insert(
        { kind: 'game', refId: request.refId },
        story.bookId,
        `${book?.title ?? 'Libro'} — Juego: ${story.title}`,
        actor,
      );
      return toResponse(await mustFind(id.toString()));
    }
    const { quiz, label } = await labelFor(request.refId);
    const id = await insert({ kind: 'quiz', refId: request.refId }, quiz.bookId, label, actor);
    return toResponse(await mustFind(id.toString()));
  }

  async function list(bookId?: string): Promise<AccessTokenResponse[]> {
    const tokens = await AccessToken.find(bookId ? { bookId } : {})
      .sort({ createdAt: -1 })
      .lean();
    return tokens.map(toResponse);
  }

  /** Revoca: impide nuevos canjes (los desbloqueos ya concedidos se conservan). */
  async function revoke(actor: Actor, id: string, reason?: string): Promise<AccessTokenResponse> {
    const revoked = await AccessToken.findOneAndUpdate(
      { _id: id, status: 'active' },
      {
        $set: {
          status: 'revoked',
          revokedAt: clock(),
          revokedBy: actor.userId,
          ...(reason ? { revokedReason: reason } : {}),
        },
      },
      { returnDocument: 'after' },
    ).lean();
    if (revoked) return toResponse(revoked);
    await mustFind(id); // 404 si no existe
    throw new AppError('CONFLICT', 'Ese código ya está revocado');
  }

  /** Rotar = revocar el actual y crear otro (el QR impreso viejo deja de servir). */
  async function rotate(actor: Actor, id: string): Promise<AccessTokenResponse> {
    const current = await mustFind(id);
    if (current.status !== 'active')
      throw new AppError('CONFLICT', 'Solo se puede rotar un código activo');
    await revoke(actor, id, 'Rotado');
    let newId: Types.ObjectId;
    try {
      newId = await insert(
        { kind: targetOf(current).kind, refId: targetOf(current).refId.toString() },
        current.bookId,
        current.label,
        actor,
      );
    } catch (error) {
      // Si no se pudo crear el nuevo, se deja el anterior como estaba.
      await AccessToken.updateOne(
        { _id: id },
        { $set: { status: 'active' }, $unset: { revokedAt: 1, revokedBy: 1, revokedReason: 1 } },
      );
      throw error;
    }
    await AccessToken.updateOne({ _id: id }, { $set: { replacedBy: newId } });
    return toResponse(await mustFind(newId.toString()));
  }

  /** URL que codifica el QR: regenera el mismo token a partir del id (nunca se guarda en claro). */
  async function qrUrl(id: string) {
    const token = await mustFind(id);
    if (token.status !== 'active') {
      throw new AppError('CONFLICT', 'Este código está revocado: no se puede descargar');
    }
    return { token, url: `${appUrl}/u/${buildAccessToken(id, secret)}` };
  }

  async function downloadSvg(id: string): Promise<{ body: string; filename: string }> {
    const { token, url } = await qrUrl(id);
    return { body: await qrSvg(url), filename: `qr-${targetOf(token).refId.toString()}.svg` };
  }

  async function downloadPdf(id: string): Promise<{ body: Buffer; filename: string }> {
    const { token, url } = await qrUrl(id);
    return {
      body: qrPdf(url, {
        title: token.label,
        subtitle: 'Escanea el código con la cámara de tu celular',
      }),
      filename: `qr-${targetOf(token).refId.toString()}.pdf`,
    };
  }

  /**
   * Busca el código activo del token y su experiencia publicada. `null` para CUALQUIER problema (token mal formado,
   * firma alterada, inexistente, revocado, quiz o libro sin publicar): mismo resultado, sin pistas.
   */
  async function lookup(token: string) {
    const id = parseAccessToken(token, secret);
    if (!id) return null;
    const doc = await AccessToken.findOne({
      _id: id,
      tokenHash: hashAccessToken(token),
      status: 'active',
    }).lean();
    if (!doc) return null;
    let experience: { bookId: Types.ObjectId; refId: Types.ObjectId; title: string };
    if (targetOf(doc).kind === 'card') {
      // Una carta archivada no se abre (su QR queda como cualquier código inválido).
      const card = await Card.findOne({ _id: targetOf(doc).refId, status: 'published' })
        .select('bookId title')
        .lean();
      if (!card) return null;
      experience = { bookId: card.bookId, refId: card._id, title: card.title };
    } else if (targetOf(doc).kind === 'game') {
      // El QR del juego es del libro: abre la historia publicada ahora, aunque se haya creado con una versión anterior
      // (cargar una versión nueva archiva la vieja y no debe dejar inservible lo impreso).
      const story = await GameStory.findOne({ bookId: doc.bookId, status: 'published' })
        .select('bookId title')
        .lean();
      if (!story) return null;
      experience = { bookId: story.bookId, refId: story._id, title: story.title };
    } else {
      const quiz = await Quiz.findById(targetOf(doc).refId)
        .select('bookId title status currentVersion')
        .lean();
      if (!quiz || quiz.status !== 'published' || quiz.currentVersion < 1) return null;
      experience = { bookId: quiz.bookId, refId: quiz._id, title: quiz.title };
    }
    const book = await Book.findById(experience.bookId).select('title status').lean();
    // Un libro en «próximamente» tiene códigos válidos (los impresos), solo que todavía no abren nada para los lectores.
    // Cualquier otro estado distinto de publicado sigue siendo «código inválido», sin pistas.
    if (book?.status !== 'published' && book?.status !== 'upcoming') return null;
    return { doc, experience, book, upcoming: book.status === 'upcoming' };
  }

  /** Metadatos mínimos para mostrar «vas a desbloquear X» antes de iniciar sesión. */
  async function resolve(token: string): Promise<ResolveAccessResponse | null> {
    const found = await lookup(token);
    if (!found) return null;
    const kind = targetOf(found.doc).kind;
    if (found.upcoming) {
      // Respuesta pública: del libro «próximamente» solo se dice su título (ya es público); el nombre de la experiencia
      // no se revela y el equipo igual puede canjear para probar lo impreso.
      return {
        valid: true,
        available: false,
        bookTitle: found.book.title,
        kind,
        title: kind === 'card' ? 'Una carta' : 'Contenido del libro',
      };
    }
    return {
      valid: true,
      bookTitle: found.book.title,
      kind,
      // Esta respuesta es pública (sin sesión): el título de una carta es un secreto hasta abrirla.
      title: kind === 'card' ? 'Una carta' : found.experience.title,
    };
  }

  /**
   * Canje idempotente: desbloquea la experiencia en la cuenta (ligado a la persona, no al dispositivo).
   *
   * El equipo (modo prueba) **no escribe nada**: ni el desbloqueo (que bloquearía eliminar una carta «ya abierta por
   * lectores») ni el contador del código (`redeemCount`/`lastRedeemedAt`, que son estadísticas reales). Responde igual
   * para que la pantalla funcione, y el servidor deja pasar al equipo sin desbloqueo en cada petición.
   */
  async function redeem(
    actor: { userId: string; role: Role },
    token: string,
  ): Promise<RedeemAccessResponse | null> {
    const found = await lookup(token);
    if (!found) return null;
    // Un libro en «próximamente» solo se canjea desde el equipo (prueba de lo impreso, sin escribir nada).
    if (found.upcoming && !isStaff(actor.role)) {
      throw new AppError('NOT_PUBLISHED', 'Este libro todavía no está disponible');
    }
    if (isStaff(actor.role)) {
      return {
        kind: targetOf(found.doc).kind,
        refId: found.experience.refId.toString(),
        bookId: found.experience.bookId.toString(),
        title: found.experience.title,
        alreadyUnlocked: false,
      };
    }
    const userId = actor.userId;
    const now = clock();
    const first = await progress.unlock({
      userId,
      bookId: found.experience.bookId.toString(),
      kind: targetOf(found.doc).kind,
      refId: found.experience.refId.toString(),
      accessTokenId: found.doc._id.toString(),
      at: now,
    });
    await AccessToken.updateOne(
      { _id: found.doc._id },
      { $set: { lastRedeemedAt: now }, ...(first ? { $inc: { redeemCount: 1 } } : {}) },
    );
    return {
      kind: targetOf(found.doc).kind,
      refId: found.experience.refId.toString(),
      bookId: found.experience.bookId.toString(),
      title: found.experience.title,
      alreadyUnlocked: !first,
    };
  }

  return { create, list, revoke, rotate, downloadSvg, downloadPdf, resolve, redeem };
}

export type AccessService = ReturnType<typeof createAccessService>;
